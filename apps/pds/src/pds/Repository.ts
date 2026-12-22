/**
 * Signs repository updates and stores the head and public event in one transaction.
 */
import { LexCbor, SignedRepo, Tid } from "effect-atproto";
import { PostTraceCommit, PostTraceSpan } from "@repo/domain/PostTrace";
import { Commit } from "@repo/domain/RepoStream";
import {
  Context,
  Data,
  DateTime,
  Effect,
  Layer,
  Schema,
  Semaphore,
  Stream,
  Struct,
} from "effect";
import { SqlClient } from "effect/sql";
import { rememberCommitSpan } from "../../../../infra/PostTraceContext.js";
import { PostCollection, type PostCreated, TextPost } from "./Contract.js";

class WriteRejected extends Data.TaggedError("PdsWriteRejected")<{
  readonly code: "InvalidSwap" | "RecordAlreadyExists" | "RepoBusy";
}> {}

class RepositoryError extends Data.TaggedError("PdsRepositoryError")<{
  readonly reason: "BindingMismatch" | "MissingHead" | "OperationFailed";
  readonly cause?: unknown;
}> {}

const operationFailed = (cause: unknown) =>
  new RepositoryError({ reason: "OperationFailed", cause });

class FutureCursor extends Data.TaggedError("PdsFutureCursor")<{}> {}

interface RepoAccount {
  readonly did: string;
  readonly handle?: string | undefined;
  readonly key: SignedRepo.SigningKey;
}

interface Head {
  readonly cid: string | null;
  readonly car: Uint8Array | null;
}

interface StoredPost {
  readonly uri: string;
  readonly cid: string;
  readonly value: TextPost;
}

interface PostPage {
  readonly records: ReadonlyArray<StoredPost>;
  readonly cursor?: string;
}

interface CommitMeta {
  readonly cid: string;
  readonly rev: string;
}

interface WriteTarget {
  readonly rkey: string;
  readonly swapCommit?: string;
  readonly swapRecord?: string | null;
}

const CommitBody = LexCbor.from(Commit.mapFields(Struct.omit(["seq"])));
const decodeCommitBody = Schema.decodeEffect(CommitBody);
const encodeCommitBody = Schema.encodeEffect(CommitBody);
const decodePost = Schema.decodeEffect(LexCbor.from(TextPost));

/** Local repository writer and committed-event reader for one PDS account. */
export class PdsRepository extends Context.Service<
  PdsRepository,
  {
    readonly did: string;
    /** The configured handle, when this PDS provides handle lookup. */
    readonly handle: string | undefined;
    readonly create: (
      post: TextPost,
      rkey: string | undefined,
      swap: string | undefined,
    ) => Effect.Effect<PostCreated, WriteRejected | RepositoryError>;
    /** Insert or replace a post at a fixed key, checking any supplied swaps. */
    readonly put: (
      post: TextPost,
      target: WriteTarget,
    ) => Effect.Effect<PostCreated, WriteRejected | RepositoryError>;
    /** Delete a post if present, checking any supplied swaps. */
    readonly remove: (
      target: WriteTarget,
    ) => Effect.Effect<
      { readonly commit?: CommitMeta },
      WriteRejected | RepositoryError
    >;
    /**
     * Read a post at the committed head. With a CID, return the post only if
     * its current version matches that CID. Return null when no post matches.
     */
    readonly getRecord: (
      rkey: string,
      cid?: string,
    ) => Effect.Effect<StoredPost | null, RepositoryError>;
    /**
     * Read one page in descending record-key order, or ascending when
     * `reverse` is true. Reuse the returned cursor with the same order to
     * continue after the page's last record. The final page has no cursor.
     */
    readonly listRecords: (
      limit: number,
      cursor?: string,
      reverse?: boolean,
    ) => Effect.Effect<PostPage, RepositoryError>;
    /** Read the full committed CAR, or null before the first write. */
    readonly snapshot: Effect.Effect<Uint8Array | null, RepositoryError>;
    readonly events: (
      cursor: number | undefined,
    ) => Stream.Stream<Commit, FutureCursor | RepositoryError>;
  }
>()("@repo/pds/Repository") {
  /** Bind a database to one account and its configured signing key. */
  static readonly layer = ({ did, handle, key }: RepoAccount) =>
    Layer.effect(
      PdsRepository,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tids = yield* Tid.Generator;
        const repository = yield* SignedRepo.Repository;
        const signer = key.did();
        const writer = yield* Semaphore.make(1);
        yield* sql`CREATE TABLE IF NOT EXISTS pds_repo (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          did TEXT NOT NULL,
          signer TEXT NOT NULL,
          cid TEXT,
          car BLOB
        ) STRICT`;
        yield* sql`CREATE TABLE IF NOT EXISTS pds_repo_event (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          body BLOB NOT NULL
        ) STRICT`;

        // Only a database without commits can start with an empty head.
        const emptyHistory = sql`NOT EXISTS (SELECT 1 FROM pds_repo_event)`;

        yield* sql`INSERT INTO pds_repo (id, did, signer)
          SELECT 1, ${did}, ${signer} WHERE ${emptyHistory}
          ON CONFLICT (id) DO NOTHING`;

        const validHead = sql`id = 1 AND (
          (cid IS NOT NULL AND car IS NOT NULL) OR
          (cid IS NULL AND car IS NULL AND ${emptyHistory})
        )`;

        const [configured] = yield* sql<{ did: string; signer: string }>`
          SELECT did, signer FROM pds_repo WHERE ${validHead}
        `;

        if (!configured)
          return yield* new RepositoryError({ reason: "MissingHead" });

        if (configured.did !== did || configured.signer !== signer) {
          return yield* new RepositoryError({
            reason: "BindingMismatch",
          });
        }

        const readHead = Effect.gen(function* () {
          const [head] =
            yield* sql<Head>`SELECT cid, car FROM pds_repo WHERE ${validHead}`;

          if (!head)
            return yield* new RepositoryError({
              reason: "MissingHead",
            });

          return head;
        }).pipe(
          Effect.catchTag("SqlError", (cause) =>
            Effect.fail(operationFailed(cause)),
          ),
        );

        const open = (head: Head) => repository.open(did, head.car, head.cid);

        const readSnapshot = readHead.pipe(Effect.flatMap(open));

        const write = Effect.fn(PostTraceSpan.pds)(
          function* <A>(
            swap: string | undefined,
            prepare: (snapshot: SignedRepo.Snapshot) => Effect.Effect<
              {
                readonly staged: SignedRepo.StagedWrite | null;
                readonly result: A;
              },
              | WriteRejected
              | SignedRepo.RepositoryError
              | SignedRepo.RecordAlreadyExists
              | SignedRepo.RecordNotFound
              | Schema.SchemaError
            >,
          ) {
            const head = yield* readHead;

            if (swap !== undefined && swap !== head.cid)
              return yield* new WriteRejected({ code: "InvalidSwap" });

            const snapshot = yield* open(head);
            const { staged, result } = yield* prepare(snapshot);

            if (staged === null) return result;

            const time = DateTime.formatIso(yield* DateTime.now);

            const event = yield* encodeCommitBody({
              ...staged.diff,
              time,
              rebase: false,
              tooBig: false,
              blobs: [],
            });

            const commit = staged.diff.commit.toString();
            const writeSpan = yield* Effect.option(Effect.currentSpan);

            yield* sql.withTransaction(
              Effect.gen(function* () {
                const updated = yield* sql`
                  UPDATE pds_repo SET cid = ${commit}, car = ${staged.snapshot}
                  WHERE id = 1 AND cid IS ${head.cid} RETURNING cid
                `;

                if (updated.length === 0)
                  return yield* new WriteRejected({ code: "RepoBusy" });

                yield* sql`INSERT INTO pds_repo_event (body) VALUES (${event})`;
                yield* rememberCommitSpan(commit, "pds", writeSpan);
              }),
            );

            yield* Effect.annotateCurrentSpan(PostTraceCommit, commit);

            return result;
          },
          (effect) => writer.withPermit(effect),
          Effect.catchTags({
            SqlError: (cause) => Effect.fail(operationFailed(cause)),
            SchemaError: (cause) => Effect.fail(operationFailed(cause)),
            SignedRepositoryError: (cause) =>
              Effect.fail(operationFailed(cause)),
            SignedRecordAlreadyExists: () =>
              Effect.fail(new WriteRejected({ code: "RecordAlreadyExists" })),
            SignedRecordNotFound: (cause) =>
              Effect.fail(operationFailed(cause)),
          }),
        );

        const postWritten = (
          rkey: string,
          staged: SignedRepo.StagedCreate | SignedRepo.StagedUpdate,
        ) => ({
          uri: `at://${did}/${PostCollection}/${rkey}`,
          cid: staged.recordCid.toString(),
          commit: commitMeta(staged.diff),
          validationStatus: "valid" as const,
        });

        const create = (post: TextPost, requestedKey?: string, swap?: string) =>
          write(
            swap,
            Effect.fnUntraced(function* (snapshot) {
              const rkey =
                requestedKey ?? (yield* tids.next(snapshot.head?.rev));

              const staged = yield* snapshot.stageCreate(
                key,
                PostCollection,
                rkey,
                post,
              );

              return { staged, result: postWritten(rkey, staged) };
            }),
          );

        const put = (
          post: TextPost,
          { rkey, swapCommit, swapRecord }: WriteTarget,
        ) =>
          write(
            swapCommit,
            Effect.fnUntraced(function* (snapshot) {
              const existing = yield* snapshot.getRecord(PostCollection, rkey);

              if (
                swapRecord !== undefined &&
                (existing?.cid.toString() ?? null) !== swapRecord
              )
                return yield* new WriteRejected({ code: "InvalidSwap" });

              const staged =
                existing === null
                  ? yield* snapshot.stageCreate(key, PostCollection, rkey, post)
                  : yield* snapshot.stageUpdate(
                      key,
                      PostCollection,
                      rkey,
                      post,
                    );

              return { staged, result: postWritten(rkey, staged) };
            }),
          );

        const remove = ({ rkey, swapCommit, swapRecord }: WriteTarget) =>
          write(
            swapCommit,
            Effect.fnUntraced(function* (snapshot) {
              if (swapRecord !== undefined) {
                const existing = yield* snapshot.getRecord(
                  PostCollection,
                  rkey,
                );

                if ((existing?.cid.toString() ?? null) !== swapRecord)
                  return yield* new WriteRejected({ code: "InvalidSwap" });
              }

              const staged = yield* snapshot.stageDelete(
                key,
                PostCollection,
                rkey,
              );

              return {
                staged,
                result:
                  staged === null ? {} : { commit: commitMeta(staged.diff) },
              };
            }),
          );

        const getRecord = Effect.fn("PdsRepository.getRecord")(
          function* (rkey: string, pinnedCid?: string) {
            const snapshot = yield* readSnapshot;

            const record = yield* snapshot.getRecord(
              PostCollection,
              rkey,
              pinnedCid,
            );

            return record === null ? null : yield* readPost(did, record);
          },
          Effect.catchTag("SignedRepositoryError", (cause) =>
            Effect.fail(operationFailed(cause)),
          ),
        );

        const listRecords = Effect.fn("PdsRepository.listRecords")(
          function* (limit: number, cursor?: string, reverse: boolean = false) {
            const snapshot = yield* readSnapshot;

            const page = yield* snapshot.listRecords(
              PostCollection,
              limit,
              cursor,
              reverse,
            );

            const records = yield* Effect.forEach(page.records, (record) =>
              readPost(did, record),
            );

            return { ...page, records };
          },
          Effect.catchTag("SignedRepositoryError", (cause) =>
            Effect.fail(operationFailed(cause)),
          ),
        );

        const next = Effect.fnUntraced(function* (after: number) {
          while (true) {
            const [row] = yield* sql<{
              seq: number;
              body: Uint8Array;
            }>`
              SELECT seq, body FROM pds_repo_event WHERE seq > ${after} ORDER BY seq LIMIT 1
            `;

            if (row !== undefined) {
              const body = yield* decodeCommitBody(row.body);

              return { ...body, seq: row.seq };
            }

            // Read committed rows for both replay and live tailing to avoid a handoff gap.
            yield* Effect.sleep("100 millis");
          }
        });

        const events = (cursor: number | undefined) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const [latest] = yield* sql<{
                seq: number;
              }>`SELECT COALESCE(MAX(seq), 0) AS seq FROM pds_repo_event`;

              const tip = latest?.seq ?? 0;

              if (cursor !== undefined && cursor > tip)
                return yield* new FutureCursor();

              const after =
                cursor === undefined ? tip : Math.max(0, cursor - 1);

              return Stream.unfold(after, (seq) =>
                next(seq).pipe(
                  Effect.map((commit) => [commit, commit.seq] as const),
                ),
              );
            }),
          ).pipe(
            Stream.catchTags({
              SqlError: (cause) => Stream.fail(operationFailed(cause)),
              SchemaError: (cause) => Stream.fail(operationFailed(cause)),
            }),
          );

        return PdsRepository.of({
          did,
          handle,
          create,
          put,
          remove,
          getRecord,
          listRecords,
          snapshot: readHead.pipe(Effect.map(({ car }) => car)),
          events,
        });
      }),
    ).pipe(Layer.provide([Tid.Generator.layer, SignedRepo.Repository.layer]));
}

const readPost = Effect.fnUntraced(function* (
  did: string,
  record: SignedRepo.StoredRecord,
) {
  const value = yield* decodePost(record.bytes, {
    onExcessProperty: "error",
  }).pipe(Effect.mapError(operationFailed));

  return {
    uri: `at://${did}/${record.path}`,
    cid: record.cid.toString(),
    value,
  };
});

const commitMeta = (diff: SignedRepo.RepoDiff): CommitMeta => ({
  cid: diff.commit.toString(),
  rev: diff.rev,
});
