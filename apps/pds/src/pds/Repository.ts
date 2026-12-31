/**
 * Signs repository updates and stores the head and public event in one transaction.
 */
import { AtUri, LexCbor, SignedRepo, Syntax, Tid } from "@effect-atproto/core";
import { PostTraceCommit, PostTraceSpan } from "@repo/domain/PostTrace";
import { Commit } from "@repo/domain/RepoStream";
import {
  Array as Arr,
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
  String as Text,
  Struct,
} from "effect";
import { blockStore, operationFailed, RepositoryError } from "./BlockStore.js";
import { SqlClient } from "effect/sql";
import {
  decodeEventRows,
  decodeEventTip,
} from "../../../../infra/RepoEventRows.js";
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

class FutureCursor extends Data.TaggedError("PdsFutureCursor") {}

interface RepoAccount {
  readonly did: Syntax.Did;
}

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

/** Repository reads and signed writes for one PDS account. */
export class PdsRepository extends Context.Service<
  PdsRepository,
  {
    readonly did: string;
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
  }
>()("@repo/pds/Repository") {
  private static readonly make = Effect.fnUntraced(function* ({
    did,
  }: RepoAccount) {
    const tids = yield* Tid.Generator;
    const repository = yield* SignedRepo.Repository;
    const writer = yield* Semaphore.make(1);
    const signer = yield* SignedRepo.Signer;

    if (signer.accountDid !== did)
      return yield* new RepositoryError({ reason: "BindingMismatch" });
    const signingContext = SignedRepo.Signer.context(signer);
    const store = yield* blockStore(did, signer.keyDid);
    const sql = yield* SqlClient.SqlClient;

    const open = (root: Option.Option<LexCbor.CidLink>) =>
      repository.openBlocks({ did, root, get: store.get });

    const readSnapshot = store.readHead.pipe(Effect.flatMap(open));

    const write = Effect.fn(PostTraceSpan.pds)(
      function* <A>(
        swap: Option.Option<string>,
        prepare: (snapshot: SignedRepo.BlockView) => Effect.Effect<
          {
            readonly staged?: SignedRepo.StagedBlocks;
            readonly result: A;
          },
          | WriteRejected
          | RepositoryError
          | SignedRepo.RepositoryError
          | SignedRepo.RecordAlreadyExists
          | SignedRepo.RecordNotFound
          | SignedRepo.DuplicatePath
          | SignedRepo.SigningError
          | Schema.SchemaError,
          SignedRepo.Signer
        >,
      ) {
        const head = yield* store.readHead;

        if (
          Option.isSome(swap) &&
          !Option.exists(head, (root) => root.toString() === swap.value)
        )
          return yield* new WriteRejected({ code: "InvalidSwap" });

        const conflict = new WriteRejected({
          code: Option.isSome(swap) ? "InvalidSwap" : "RepoBusy",
        });

        // Another connection may collect the old head while we stage.
        // A stable head means the storage failure is genuine.
        const { staged, result } = yield* open(head).pipe(
          Effect.flatMap(prepare),
          Effect.provideContext(signingContext),
          Effect.catchTag(
            "SignedRepositoryError",
            Effect.fnUntraced(function* (cause) {
              const latest = yield* store.readHead;

              if (
                Option.getOrNull(Option.map(latest, String)) !==
                Option.getOrNull(Option.map(head, String))
              )
                return yield* conflict;

              return yield* cause;
            }),
          ),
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

        if (!(yield* store.commit(head, staged, event))) return yield* conflict;

        yield* Effect.annotateCurrentSpan(PostTraceCommit, commit);

        return result;
      },
      Effect.scoped,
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

    const writePost = Effect.fnUntraced(function* (
      snapshot: SignedRepo.BlockView,
      action: "create" | "update",
      rkey: string,
      record: TextPost,
    ) {
      const staged = yield* snapshot.stageWrites({
        writes: [{ action, collection: PostCollection, rkey, record }],
      });

      const [op] = staged.results;

      if (op.cid === null)
        return yield* new RepositoryError({ reason: "OperationFailed" });

      const result = {
        uri: yield* Effect.fromResult(
          AtUri.record({ repo: did, collection: PostCollection, rkey }),
        ),
        cid: Syntax.Cid.make(op.cid.toString()),
        commit: commitMeta(staged.diff),
        validationStatus: "valid" as const,
      };

      return { staged, result };
    });

    const create = (post: TextPost, requestedKey?: string, swap?: string) =>
      write(
        Option.fromUndefinedOr(swap),
        Effect.fnUntraced(function* (snapshot) {
          const rkey =
            requestedKey ??
            (yield* tids.next(Option.getOrUndefined(snapshot.head)?.rev));

          return yield* writePost(snapshot, "create", rkey, post);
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

          return yield* writePost(
            snapshot,
            Option.isNone(existing) ? "create" : "update",
            rkey,
            post,
          );
        }),
      );

    const remove = ({ rkey, swapCommit, swapRecord }: WriteTarget) =>
      write<{ readonly commit?: CommitMeta }>(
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

          if (Option.isNone(existing)) return { result: {} };

          const staged = yield* snapshot.stageWrites({
            writes: [{ action: "delete", collection: PostCollection, rkey }],
          });

          return { staged, result: { commit: commitMeta(staged.diff) } };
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
      Effect.scoped,
      sql.withTransaction,
      Effect.catchTags({
        SqlError: (cause) => Effect.fail(operationFailed(cause)),
        SignedRepositoryError: (cause) => Effect.fail(operationFailed(cause)),
      }),
    );

    const listRecords = Effect.fn("PdsRepository.listRecords")(
      function* (limit: number, cursor?: string, reverse: boolean = false) {
        const snapshot = yield* readSnapshot;

        const rows = yield* store
          .page(PostCollection, limit, Option.fromUndefinedOr(cursor), reverse)
          .pipe(Effect.mapError(operationFailed));

        const records = yield* Effect.forEach(
          Arr.take(rows, limit),
          ({ rkey, cid }) =>
            Effect.gen(function* () {
              const record = yield* snapshot.getRecord({
                collection: PostCollection,
                rkey,
                cid,
              });

              if (Option.isNone(record))
                return yield* new RepositoryError({ reason: "MissingHead" });

              return yield* readPost(did, record.value);
            }),
        );

        const last = rows[limit - 1];

        return last && rows.length > limit
          ? { records, cursor: last.rkey }
          : { records };
      },
      Effect.scoped,
      sql.withTransaction,
      Effect.catchTags({
        SqlError: (cause) => Effect.fail(operationFailed(cause)),
        SignedRepositoryError: (cause) => Effect.fail(operationFailed(cause)),
      }),
    );

    return PdsRepository.of({
      did,
      applyWrites,
      create,
      put,
      remove,
      getRecord,
      listRecords,
      snapshot: store.snapshot.pipe(Effect.withSpan("PdsRepository.snapshot")),
    });
  });

  /** Bind a database to one account and its configured signing key. */
  static readonly layer = (account: RepoAccount) =>
    Layer.effect(this, this.make(account)).pipe(
      Layer.provide([Tid.Generator.layer, SignedRepo.Repository.layer]),
    );
}

interface HostedAccount extends RepoAccount {
  readonly handle?: string;
  readonly key: SignedRepo.Keypair;
}

const configureAccounts = Effect.fnUntraced(function* (
  accounts: Arr.NonEmptyReadonlyArray<HostedAccount>,
) {
  const sql = yield* SqlClient.SqlClient;
  const repositories = new Map<string, PdsRepository["Service"]>();

  // Provision membership once, under the same write transaction as the
  // bindings. Another process must not extend a live host's account set.
  const existing =
    yield* sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'pds_repo'`;

  if (existing.length > 0) {
    const expected = Arr.map(accounts, (account) => account.did);

    const mismatch =
      yield* sql`SELECT 1 WHERE (SELECT COUNT(*) FROM pds_repo) <> ${expected.length}
      OR EXISTS (SELECT 1 FROM pds_repo WHERE NOT ${sql.in("did", expected)})`;

    if (mismatch.length > 0)
      return yield* new RepositoryError({ reason: "BindingMismatch" });
  }

  yield* Effect.forEach(
    accounts,
    Effect.fnUntraced(function* (account) {
      const { did, handle, key } = account;
      const alias = handle === undefined ? undefined : Text.toLowerCase(handle);

      if (
        repositories.has(did) ||
        (alias !== undefined &&
          (!Schema.is(Syntax.Handle)(alias) || repositories.has(alias)))
      )
        return yield* new RepositoryError({ reason: "BindingMismatch" });

      const context = yield* Layer.build(
        PdsRepository.layer(account).pipe(
          Layer.provide(
            SignedRepo.Signer.layerFromKeypair({
              accountDid: did,
              keypair: key,
            }),
          ),
        ),
      );

      const repository = Context.get(context, PdsRepository);

      repositories.set(did, repository);

      if (alias !== undefined) repositories.set(alias, repository);

      return undefined;
    }),
    { discard: true },
  );

  // Never expose a previous account's events from a differently configured host.
  const missing =
    yield* sql`SELECT did FROM (SELECT did FROM pds_repo UNION SELECT did FROM pds_repo_event) WHERE NOT ${sql.in(
      "did",
      Arr.map(accounts, (account) => account.did),
    )} LIMIT 1`;

  if (missing.length > 0)
    return yield* new RepositoryError({ reason: "BindingMismatch" });

  // A standalone repository layer can also open this file. Keep that path
  // from provisioning another DID once the host has sealed its membership.
  yield* sql`CREATE TRIGGER IF NOT EXISTS pds_host_membership BEFORE INSERT ON pds_repo
    WHEN NOT EXISTS (SELECT 1 FROM pds_repo WHERE did = NEW.did)
    BEGIN SELECT RAISE(ABORT, 'Host membership is fixed'); END`;

  return repositories;
});

/** Resolve configured accounts and expose one ordered event stream for this host. */
export class PdsHost extends Context.Service<
  PdsHost,
  {
    /** Write a consistent SQLite backup to a new file outside a write transaction. */
    readonly backup: (filename: string) => Effect.Effect<void, RepositoryError>;
    readonly resolve: (
      identifier: string,
    ) => Option.Option<PdsRepository["Service"]>;
    readonly events: (
      cursor?: number,
    ) => Stream.Stream<Commit, FutureCursor | RepositoryError>;
  }
>()("@repo/pds/Host") {
  private static readonly make = Effect.fnUntraced(function* (
    accounts: Arr.NonEmptyReadonlyArray<HostedAccount>,
  ) {
    const sql = yield* SqlClient.SqlClient;

    const repositories = yield* sql.withTransaction(
      configureAccounts(accounts),
    );

    const next = Effect.fnUntraced(function* (after: number) {
      while (true) {
        const [row] = yield* sql`
              SELECT seq, body FROM pds_repo_event WHERE seq > ${after} ORDER BY seq LIMIT 1
            `.pipe(Effect.flatMap(decodeEventRows));

        if (row !== undefined) {
          const body = yield* decodeCommitBody(row.body);

          if (repositories.get(body.repo)?.did !== body.repo)
            return yield* new RepositoryError({ reason: "BindingMismatch" });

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

    return PdsHost.of({
      backup: Effect.fn("PdsHost.backup")((filename) =>
        sql`VACUUM INTO ${filename}`.pipe(
          Effect.asVoid,
          Effect.mapError(operationFailed),
        ),
      ),
      resolve: (identifier) =>
        Option.fromNullishOr(
          repositories.get(
            Text.startsWith(identifier, "did:")
              ? identifier
              : Text.toLowerCase(identifier),
          ),
        ),
      events,
    });
  });

  /** Bind one SQLite database to all configured accounts before serving requests. */
  static readonly layer = (
    accounts: Arr.NonEmptyReadonlyArray<HostedAccount>,
  ) => Layer.effect(this, this.make(accounts));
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
