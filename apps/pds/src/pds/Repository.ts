/**
 * Signs repository updates and stores the head and public event in one transaction.
 */
import { AtUri, LexCbor, SignedRepo, Syntax, Tid } from "@effect-atproto/core";
import { PostTraceCommit, PostTraceSpan } from "@repo/domain/PostTrace";
import { Commit } from "@repo/domain/RepoStream";
import {
  Context,
  Data,
  DateTime,
  Effect,
  Layer,
  Match,
  Option,
  Schema,
  Semaphore,
  Stream,
  Struct,
} from "effect";
import { SqlClient } from "effect/sql";
import {
  decodeEventRows,
  decodeEventTip,
} from "../../../../infra/RepoEventRows.js";
import { rememberCommitSpan } from "../../../../infra/PostTraceContext.js";
import {
  type applyWrites,
  type PostBatch,
  PostCollection,
  type PostCreated,
  type putRecord,
  TextPost,
} from "./Contract.js";

class WriteRejected extends Data.TaggedError("PdsWriteRejected")<{
  readonly cause?:
    | SignedRepo.RecordAlreadyExists
    | SignedRepo.RecordNotFound
    | SignedRepo.DuplicatePath;
  readonly code:
    | "InvalidSwap"
    | "RecordAlreadyExists"
    | "RepoBusy"
    | "InvalidRequest";
}> {}

class RepositoryError extends Data.TaggedError("PdsRepositoryError")<{
  readonly reason: "BindingMismatch" | "MissingHead" | "OperationFailed";
  readonly cause?: unknown;
}> {}

const operationFailed = (cause: unknown) =>
  new RepositoryError({ reason: "OperationFailed", cause });

class FutureCursor extends Data.TaggedError("PdsFutureCursor") {}

interface RepoAccount {
  readonly did: string;
  readonly handle?: string;
}

const Head = Schema.Union([
  Schema.Struct({ cid: Schema.Null, car: Schema.Null }),
  Schema.Struct({ cid: Syntax.Cid, car: Schema.Uint8Array }),
]);

type Head = typeof Head.Type;

const decodeHeads = Schema.decodeUnknownEffect(Schema.Array(Head));

const decodeBindings = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ did: Schema.String, signer: Schema.String })),
);

interface StoredPost {
  readonly uri: AtUri.Record;
  readonly cid: Syntax.Cid;
  readonly value: TextPost;
}

interface PostPage {
  readonly records: ReadonlyArray<StoredPost>;
  readonly cursor?: string;
}

interface CommitMeta {
  readonly cid: Syntax.Cid;
  readonly rev: Syntax.Tid;
}

type WriteTarget = Pick<
  typeof putRecord.input.schema.Type,
  "rkey" | "swapCommit" | "swapRecord"
>;

type PostWrites = (typeof PostBatch.Type)["writes"];

const CommitBody = LexCbor.from(Commit.mapFields(Struct.omit(["seq"])));
const decodeCommitBody = Schema.decodeEffect(CommitBody);
const encodeCommitBody = Schema.encodeEffect(CommitBody);
const decodePost = Schema.decodeEffect(LexCbor.from(TextPost));

const initializeHead = Effect.fnUntraced(function* (
  did: string,
  signer: string,
) {
  const sql = yield* SqlClient.SqlClient;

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

  const [configured] = yield* sql`
          SELECT did, signer FROM pds_repo WHERE ${validHead}
        `.pipe(
    Effect.flatMap(decodeBindings),
    Effect.mapError(operationFailed),
  );

  if (!configured) return yield* new RepositoryError({ reason: "MissingHead" });

  if (configured.did !== did || configured.signer !== signer) {
    return yield* new RepositoryError({
      reason: "BindingMismatch",
    });
  }

  return validHead;
});

/** Local repository writer and committed-event reader for one PDS account. */
export class PdsRepository extends Context.Service<
  PdsRepository,
  {
    readonly did: string;
    /** The configured handle, when this PDS provides handle lookup. */
    readonly handle: Option.Option<string>;
    /** Sign and persist a validated batch under the same head check as individual writes. */
    readonly applyWrites: (
      writes: PostWrites,
      swap?: string,
    ) => Effect.Effect<
      typeof applyWrites.output.schema.Type,
      WriteRejected | RepositoryError
    >;
    readonly create: (
      post: TextPost,
      rkey?: string,
      swap?: string,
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
     * its current version matches that CID. Return None when no post matches.
     */
    readonly getRecord: (
      rkey: string,
      cid?: string,
    ) => Effect.Effect<Option.Option<StoredPost>, RepositoryError>;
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
    /** Read the full committed CAR, or None before the first write. */
    readonly snapshot: Effect.Effect<
      Option.Option<Uint8Array>,
      RepositoryError
    >;
    readonly events: (
      cursor?: number,
    ) => Stream.Stream<Commit, FutureCursor | RepositoryError>;
  }
>()("@repo/pds/Repository") {
  private static readonly make = Effect.fnUntraced(function* ({
    did,
    handle,
  }: RepoAccount) {
    const sql = yield* SqlClient.SqlClient;
    const tids = yield* Tid.Generator;
    const repository = yield* SignedRepo.Repository;
    const writer = yield* Semaphore.make(1);
    const signer = yield* SignedRepo.Signer;

    if (signer.accountDid !== did)
      return yield* new RepositoryError({ reason: "BindingMismatch" });
    const signingContext = SignedRepo.Signer.context(signer);
    const validHead = yield* initializeHead(did, signer.keyDid);

    const readHead = Effect.gen(function* () {
      const [head] =
        yield* sql`SELECT cid, car FROM pds_repo WHERE ${validHead}`.pipe(
          Effect.flatMap(decodeHeads),
          Effect.mapError(operationFailed),
        );

      if (!head)
        return yield* new RepositoryError({
          reason: "MissingHead",
        });

      return head;
    });

    const open = (head: Head) =>
      repository.open({
        did,
        bytes: Option.fromNullishOr(head.car),
        expectedCid: Option.fromNullishOr(head.cid),
      });

    const readSnapshot = readHead.pipe(Effect.flatMap(open));

    const write = Effect.fn(PostTraceSpan.pds)(
      function* <A>(
        swap: Option.Option<string>,
        prepare: (snapshot: SignedRepo.Snapshot) => Effect.Effect<
          {
            readonly staged?: SignedRepo.StagedWrite;
            readonly result: A;
          },
          | WriteRejected
          | SignedRepo.RepositoryError
          | SignedRepo.RecordAlreadyExists
          | SignedRepo.RecordNotFound
          | SignedRepo.DuplicatePath
          | SignedRepo.SigningError
          | Schema.SchemaError,
          SignedRepo.Signer
        >,
      ) {
        const head = yield* readHead;

        if (Option.isSome(swap) && swap.value !== head.cid)
          return yield* new WriteRejected({ code: "InvalidSwap" });

        const snapshot = yield* open(head);

        const { staged, result } = yield* prepare(snapshot).pipe(
          Effect.provideContext(signingContext),
        );

        if (staged === undefined) return result;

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

            return yield* rememberCommitSpan(commit, "pds", writeSpan);
          }),
        );

        yield* Effect.annotateCurrentSpan(PostTraceCommit, commit);

        return result;
      },
      (effect) => writer.withPermit(effect),
      Effect.catchTags({
        SqlError: (cause) => Effect.fail(operationFailed(cause)),
        SchemaError: (cause) => Effect.fail(operationFailed(cause)),
        RepoSigningError: (cause) => Effect.fail(operationFailed(cause)),
        SignedRepositoryError: (cause) => Effect.fail(operationFailed(cause)),
        SignedRecordAlreadyExists: (cause) =>
          Effect.fail(
            new WriteRejected({ code: "RecordAlreadyExists", cause }),
          ),
        SignedDuplicatePath: (cause) =>
          Effect.fail(new WriteRejected({ code: "InvalidRequest", cause })),
        SignedRecordNotFound: (cause) =>
          Effect.fail(new WriteRejected({ code: "InvalidRequest", cause })),
      }),
    );

    const applyWrites = (writes: PostWrites, swap?: string) =>
      write(
        Option.fromUndefinedOr(swap),
        Effect.fnUntraced(function* (snapshot) {
          const operations = yield* Effect.forEach(writes, (item) =>
            Effect.gen(function* () {
              const rkey =
                item.rkey ??
                (yield* tids.next(Option.getOrUndefined(snapshot.head)?.rev));

              const target = { collection: item.collection, rkey };

              return Match.value(item).pipe(
                Match.discriminatorsExhaustive("$type")({
                  "com.atproto.repo.applyWrites#create": ({ value }) =>
                    ({ ...target, action: "create", record: value }) as const,
                  "com.atproto.repo.applyWrites#update": ({ value }) =>
                    ({ ...target, action: "update", record: value }) as const,
                  "com.atproto.repo.applyWrites#delete": () =>
                    ({ ...target, action: "delete" }) as const,
                }),
              );
            }),
          );

          const staged = yield* snapshot.stageWrites({ writes: operations });

          const results = yield* Effect.forEach(
            staged.results,
            Effect.fnUntraced(function* (op) {
              if (op.action === "delete")
                return {
                  $type: "com.atproto.repo.applyWrites#deleteResult",
                } as const;

              return {
                $type: `com.atproto.repo.applyWrites#${op.action}Result`,
                uri: yield* Effect.fromResult(
                  AtUri.record({ repo: did, path: op.path }),
                ),
                cid: Syntax.Cid.make(op.cid.toString()),
                validationStatus: "valid",
              } as const;
            }),
          );

          return {
            staged,
            result: { commit: commitMeta(staged.diff), results },
          };
        }),
      );

    const postWritten = Effect.fnUntraced(function* (
      rkey: string,
      staged: SignedRepo.StagedCreate | SignedRepo.StagedUpdate,
    ) {
      return {
        uri: yield* Effect.fromResult(
          AtUri.record({ repo: did, collection: PostCollection, rkey }),
        ),
        cid: Syntax.Cid.make(staged.recordCid.toString()),
        commit: commitMeta(staged.diff),
        validationStatus: "valid" as const,
      };
    });

    const create = (post: TextPost, requestedKey?: string, swap?: string) =>
      write(
        Option.fromUndefinedOr(swap),
        Effect.fnUntraced(function* (snapshot) {
          const rkey =
            requestedKey ??
            (yield* tids.next(Option.getOrUndefined(snapshot.head)?.rev));

          const staged = yield* snapshot.stageCreate({
            collection: PostCollection,
            rkey,
            record: post,
          });

          return { staged, result: yield* postWritten(rkey, staged) };
        }),
      );

    const put = (
      post: TextPost,
      { rkey, swapCommit, swapRecord }: WriteTarget,
    ) =>
      write(
        Option.fromUndefinedOr(swapCommit),
        Effect.fnUntraced(function* (snapshot) {
          const existing = yield* snapshot.getRecord({
            collection: PostCollection,
            rkey,
          });

          if (
            swapRecord !== undefined &&
            (Option.isSome(existing) ? existing.value.cid.toString() : null) !==
              swapRecord
          )
            return yield* new WriteRejected({ code: "InvalidSwap" });

          const staged = Option.isNone(existing)
            ? yield* snapshot.stageCreate({
                collection: PostCollection,
                rkey,
                record: post,
              })
            : yield* snapshot.stageUpdate({
                collection: PostCollection,
                rkey,
                record: post,
              });

          return { staged, result: yield* postWritten(rkey, staged) };
        }),
      );

    const remove = ({ rkey, swapCommit, swapRecord }: WriteTarget) =>
      write<{ readonly commit?: CommitMeta }>(
        Option.fromUndefinedOr(swapCommit),
        Effect.fnUntraced(function* (snapshot) {
          if (swapRecord !== undefined) {
            const existing = yield* snapshot.getRecord({
              collection: PostCollection,
              rkey,
            });

            if (
              (Option.isSome(existing)
                ? existing.value.cid.toString()
                : null) !== swapRecord
            )
              return yield* new WriteRejected({ code: "InvalidSwap" });
          }

          const staged = yield* snapshot.stageDelete({
            collection: PostCollection,
            rkey,
          });

          return Option.isNone(staged)
            ? { result: {} }
            : {
                staged: staged.value,
                result: { commit: commitMeta(staged.value.diff) },
              };
        }),
      );

    const getRecord = Effect.fn("PdsRepository.getRecord")(
      function* (rkey: string, pinnedCid?: string) {
        const snapshot = yield* readSnapshot;

        const target = { collection: PostCollection, rkey };

        const record = yield* snapshot.getRecord(
          pinnedCid === undefined ? target : { ...target, cid: pinnedCid },
        );

        return Option.isNone(record)
          ? Option.none()
          : Option.some(yield* readPost(did, record.value));
      },
      Effect.catchTag("SignedRepositoryError", (cause) =>
        Effect.fail(operationFailed(cause)),
      ),
    );

    const listRecords = Effect.fn("PdsRepository.listRecords")(
      function* (limit: number, cursor?: string, reverse: boolean = false) {
        const snapshot = yield* readSnapshot;

        const options = { collection: PostCollection, limit, reverse };

        const page = yield* snapshot.listRecords(
          cursor === undefined ? options : { ...options, cursor },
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
        const [row] = yield* sql`
              SELECT seq, body FROM pds_repo_event WHERE seq > ${after} ORDER BY seq LIMIT 1
            `.pipe(Effect.flatMap(decodeEventRows));

        if (row !== undefined) {
          const body = yield* decodeCommitBody(row.body);

          return { ...body, seq: row.seq };
        }

        // Read committed rows for both replay and live tailing to avoid a handoff gap.
        yield* Effect.sleep("100 millis");
      }
    });

    const events = (cursor?: number) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const [{ seq: tip }] =
            yield* sql`SELECT COALESCE(MAX(seq), 0) AS seq FROM pds_repo_event`.pipe(
              Effect.flatMap(decodeEventTip),
            );

          if (cursor !== undefined && cursor > tip)
            return yield* new FutureCursor();

          const after = cursor === undefined ? tip : Math.max(0, cursor - 1);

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
      handle: Option.fromNullishOr(handle),
      applyWrites,
      create,
      put,
      remove,
      getRecord,
      listRecords,
      snapshot: readHead.pipe(
        Effect.map(({ car }) => Option.fromNullishOr(car)),
        Effect.withSpan("PdsRepository.snapshot"),
      ),
      events,
    });
  });

  /** Bind a database to one account and its configured signing key. */
  static readonly layer = (account: RepoAccount) =>
    Layer.effect(this, this.make(account)).pipe(
      Layer.provide([Tid.Generator.layer, SignedRepo.Repository.layer]),
    );
}

const readPost = Effect.fnUntraced(function* (
  did: string,
  record: SignedRepo.StoredRecord,
) {
  const value = yield* decodePost(record.bytes, {
    onExcessProperty: "error",
  });

  return {
    uri: yield* Effect.fromResult(
      AtUri.record({ repo: did, path: record.path }),
    ),
    cid: Syntax.Cid.make(record.cid.toString()),
    value,
  };
}, Effect.mapError(operationFailed));

const commitMeta = (diff: SignedRepo.RepoDiff): CommitMeta => ({
  cid: Syntax.Cid.make(diff.commit.toString()),
  rev: diff.rev,
});
