/**
 * Signs repository updates and stores the head and public event in one transaction.
 */
import { TID } from "@atproto/common-web";
import type { Keypair } from "@atproto/crypto";
import { decode, encode, type LexValue } from "@atproto/lex-cbor";
import { Commit } from "@repo/domain/RepoStream";
import {
  blocksToCarFile,
  MemoryBlockstore,
  readCarWithRoot,
  Repo,
  WriteOpAction,
  type RecordCreateOp,
} from "@atproto/repo";
import {
  Context,
  Data,
  DateTime,
  Effect,
  Layer,
  Schema,
  Semaphore,
  Stream,
} from "effect";
import { SqlClient } from "effect/sql";
import { PostCollection, type PostCreated, type TextPost } from "./Contract.js";

class WriteRejected extends Data.TaggedError("PdsWriteRejected")<{
  readonly code: "InvalidSwap" | "RecordAlreadyExists" | "RepoBusy";
}> {}

class RepositoryError extends Data.TaggedError("PdsRepositoryError")<{
  readonly cause: unknown;
}> {}

class FutureCursor extends Data.TaggedError("PdsFutureCursor")<{}> {}

interface RepoAccount {
  readonly did: string;
  readonly key: Keypair;
}

interface Head {
  readonly cid: string | null;
  readonly car: Uint8Array | null;
}

const decodeCommit = Schema.decodeUnknownEffect(Commit);

const operation = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new RepositoryError({ cause }),
  });

/** Local repository writer and committed-event reader for one PDS account. */
export class PdsRepository extends Context.Service<
  PdsRepository,
  {
    readonly did: string;
    readonly create: (
      post: TextPost,
      rkey: string | undefined,
      swap: string | undefined,
    ) => Effect.Effect<PostCreated, WriteRejected | RepositoryError>;
    readonly events: (
      cursor: number | undefined,
    ) => Stream.Stream<Commit, FutureCursor | RepositoryError>;
  }
>()("@repo/pds/Repository") {
  /** Bind a database to one account and its configured signing key. */
  static readonly layer = ({ did, key }: RepoAccount) =>
    Layer.effect(
      PdsRepository,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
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
        yield* sql`INSERT INTO pds_repo (id, did, signer) VALUES (1, ${did}, ${signer})
          ON CONFLICT (id) DO NOTHING`;

        const [configured] = yield* sql<{ did: string; signer: string }>`
          SELECT did, signer FROM pds_repo WHERE id = 1
        `;

        if (configured?.did !== did || configured.signer !== signer) {
          return yield* new RepositoryError({
            cause: new Error(
              "The database belongs to a different repository or signing key.",
            ),
          });
        }

        const create = Effect.fn("PdsRepository.create")(
          function* (
            post: TextPost,
            requestedKey: string | undefined,
            swap: string | undefined,
          ) {
            const [head] =
              yield* sql<Head>`SELECT cid, car FROM pds_repo WHERE id = 1`;

            if (!head)
              return yield* new RepositoryError({
                cause: new Error("Repository head is missing."),
              });

            if (swap !== undefined && swap !== head.cid)
              return yield* new WriteRejected({ code: "InvalidSwap" });

            const staged = yield* stageCommit(
              did,
              key,
              head,
              post,
              requestedKey,
            );

            // The head is visible only if the corresponding sequence was committed.
            yield* sql.withTransaction(
              Effect.gen(function* () {
                const updated = yield* sql<{ cid: string }>`
              UPDATE pds_repo SET cid = ${staged.result.commit.cid}, car = ${staged.snapshot}
              WHERE id = 1 AND cid IS ${head.cid} RETURNING cid
            `;

                if (updated.length === 0)
                  return yield* new WriteRejected({ code: "RepoBusy" });
                yield* sql`INSERT INTO pds_repo_event (body) VALUES (${staged.event})`;
              }),
            );

            return staged.result;
          },
          (effect) => writer.withPermit(effect),
          Effect.catchTag("SqlError", (cause) =>
            Effect.fail(new RepositoryError({ cause })),
          ),
        );

        const next = Effect.fnUntraced(function* (after: number) {
          while (true) {
            const [row] = yield* sql<{ seq: number; body: Uint8Array }>`
              SELECT seq, body FROM pds_repo_event WHERE seq > ${after} ORDER BY seq LIMIT 1
            `;

            if (row !== undefined) {
              const data = yield* Effect.try({
                try: () => decode<Record<string, LexValue>>(row.body),
                catch: (cause) => new RepositoryError({ cause }),
              });

              return yield* decodeCommit({ ...data, seq: row.seq });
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
              SqlError: (cause) => Stream.fail(new RepositoryError({ cause })),
              SchemaError: (cause) =>
                Stream.fail(new RepositoryError({ cause })),
            }),
          );

        return PdsRepository.of({ did, create, events });
      }),
    );
}

const loadHead = Effect.fnUntraced(function* (head: Head) {
  if (head.car === null && head.cid === null) return null;
  const car = head.car;

  if (car === null)
    return yield* new RepositoryError({
      cause: new Error("The repository head has no CAR."),
    });
  const { root, blocks } = yield* operation(() => readCarWithRoot(car));

  if (root.toString() !== head.cid)
    return yield* new RepositoryError({
      cause: new Error("The repository CAR root differs from the saved head."),
    });
  const storage = new MemoryBlockstore(blocks);
  const repo = yield* operation(() => Repo.load(storage, root));

  return { storage, repo };
});

const stageCommit = Effect.fnUntraced(function* (
  did: string,
  key: Keypair,
  head: Head,
  post: TextPost,
  requestedKey: string | undefined,
) {
  const previous = yield* loadHead(head);
  const storage = previous?.storage ?? new MemoryBlockstore();
  const rkey = requestedKey ?? TID.nextStr(previous?.repo.commit.rev);

  if (
    previous &&
    (yield* operation(() => previous.repo.getRecord(PostCollection, rkey))) !==
      null
  ) {
    return yield* new WriteRejected({ code: "RecordAlreadyExists" });
  }

  const write: RecordCreateOp = {
    action: WriteOpAction.Create,
    collection: PostCollection,
    rkey,
    record: post,
  };

  const update = yield* operation(() =>
    previous
      ? previous.repo.formatCommit(write, key)
      : Repo.formatInitCommit(storage, did, key, [write]),
  );

  const repo = yield* operation(() => Repo.createFromCommit(storage, update));
  const path = `${PostCollection}/${rkey}`;
  const cid = yield* operation(() => repo.data.get(path));

  if (!cid)
    return yield* new RepositoryError({
      cause: new Error("The new record has no CID."),
    });

  const snapshot = yield* operation(() =>
    blocksToCarFile(repo.cid, storage.blocks),
  );

  const blocks = yield* operation(() =>
    blocksToCarFile(repo.cid, update.relevantBlocks),
  );

  if (blocks.byteLength > 2_000_000)
    return yield* new RepositoryError({
      cause: new Error(
        "The repository diff exceeds the commit event size limit.",
      ),
    });
  const time = DateTime.formatIso(yield* DateTime.now);

  const event = yield* Effect.try({
    try: () => {
      const payload = {
        repo: did,
        commit: repo.cid,
        rev: repo.commit.rev,
        since: previous?.repo.commit.rev ?? null,
        ops: [{ action: "create", path, cid }],
        blocks,
        time,
        rebase: false,
        tooBig: false,
        blobs: [],
      } satisfies Omit<Commit, "seq">;

      return encode(
        previous
          ? { ...payload, prevData: previous.repo.commit.data }
          : payload,
      );
    },
    catch: (cause) => new RepositoryError({ cause }),
  });

  return {
    snapshot,
    event,
    result: {
      uri: `at://${did}/${path}`,
      cid: cid.toString(),
      commit: { cid: repo.cid.toString(), rev: repo.commit.rev },
      validationStatus: "valid" as const,
    },
  };
});
