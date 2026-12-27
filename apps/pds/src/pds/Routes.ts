/**
 * Mounts the protected post write, public reads, and repository event stream.
 */
import { XrpcServer, Sync, type Xrpc } from "@effect-atproto/core";
import { getRepo, subscribeRepos } from "@repo/domain/RepoStream";
import {
  Array as Arr,
  Data,
  Effect,
  Option,
  Predicate,
  Schema,
  Stream,
  String as Text,
} from "effect";
import { traceCommitFrame } from "../../../../infra/PostTraceContext.js";
import {
  applyWrites,
  CreatePostScope,
  createRecord,
  deleteRecord,
  getRecord,
  listRecords,
  PdsApi,
  PostBatch,
  PostCollection,
  PostWriteScope,
  putRecord,
  TextPost,
} from "./Contract.js";
import { PdsRepository } from "./Repository.js";

const decodePost = Schema.decodeUnknownEffect(TextPost);

const { "#commit": commitMessage } =
  Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>();

const readableRepository = Effect.fnUntraced(function* (repo: string) {
  const repository = yield* PdsRepository;

  if (
    repo !== repository.did &&
    !Option.contains(repository.handle, Text.toLowerCase(repo))
  )
    return yield* Effect.fail(
      XrpcServer.error("InvalidRequest", {
        message: "The repository is not hosted by this PDS.",
      }),
    );

  return repository;
});

const writableRepository = Effect.fnUntraced(function* (
  repo: string,
  operation: "create" | "put" | "delete",
  writes: ReadonlyArray<{ readonly collection: string }>,
) {
  const account = yield* XrpcServer.CurrentAccount;
  const repository = yield* PdsRepository;

  if (
    (repo !== repository.did &&
      !Option.contains(repository.handle, Text.toLowerCase(repo))) ||
    account.did !== repository.did ||
    !(
      account.scopes.includes(PostWriteScope) ||
      (operation === "create" && account.scopes.includes(CreatePostScope))
    )
  )
    return yield* Effect.fail(XrpcServer.error("Forbidden"));

  if (Arr.some(writes, (write) => write.collection !== PostCollection))
    return yield* Effect.fail(
      XrpcServer.error("InvalidRequest", {
        message: "This PDS accepts text posts.",
      }),
    );

  return repository;
});

const validatedPost = Effect.fnUntraced(function* (input: {
  readonly validate?: boolean;
  readonly record: unknown;
}) {
  if (input.validate === false)
    return yield* Effect.fail(
      XrpcServer.error("InvalidRequest", {
        message: "This PDS requires record validation.",
      }),
    );

  return yield* decodePost(input.record, { onExcessProperty: "error" }).pipe(
    Effect.mapError(() =>
      XrpcServer.error("InvalidRequest", {
        message: "Expected a text-only post with a valid createdAt.",
      }),
    ),
  );
});

type WriteError = Effect.Error<ReturnType<PdsRepository["Service"]["create"]>>;

const logWriteFailure = (error: WriteError) =>
  Effect.logError("PDS post write failed", error).pipe(
    Effect.andThen(Effect.fail(XrpcServer.error("InternalServerError"))),
  );

const handleMutationFailure = (
  error: WriteError,
): Effect.Effect<
  never,
  XrpcServer.DeclaredError<
    "InvalidRequest" | "InvalidSwap" | "RepoBusy" | "InternalServerError"
  >
> =>
  Predicate.isTagged(error, "PdsWriteRejected")
    ? Effect.fail(
        XrpcServer.error(
          error.code === "RecordAlreadyExists" ? "InvalidRequest" : error.code,
        ),
      )
    : logWriteFailure(error);

const writeStatus = {
  Forbidden: 403,
  InvalidRequest: 400,
  InvalidSwap: 400,
  RepoBusy: 409,
  InternalServerError: 500,
} as const;

const decodeBatch = Schema.decodeUnknownEffect(PostBatch, {
  onExcessProperty: "error",
});

const batch = Effect.fnUntraced(function* (
  input: typeof applyWrites.input.schema.Type,
) {
  const onlyCreates = Arr.every(
    input.writes,
    (item) => item.$type === "com.atproto.repo.applyWrites#create",
  );

  const repository = yield* writableRepository(
    input.repo,
    onlyCreates ? "create" : "put",
    input.writes,
  );

  const { writes } = yield* decodeBatch(input).pipe(
    Effect.mapError(() => XrpcServer.error("InvalidRequest")),
  );

  return yield* repository
    .applyWrites(writes, input.swapCommit)
    .pipe(Effect.catch(handleMutationFailure));
});

/** Supply the PDS repository and an account verifier to mount the routes. */
export const PdsRoutes = XrpcServer.layer(PdsApi, (builder) =>
  builder
    .handle(applyWrites, ({ input }) => batch(input), {
      errorStatus: writeStatus,
    })
    .handle(
      createRecord,
      ({ input }) =>
        Effect.gen(function* () {
          const repository = yield* writableRepository(input.repo, "create", [
            input,
          ]);

          const post = yield* validatedPost(input);

          return yield* repository
            .create(post, input.rkey, input.swapCommit)
            .pipe(
              Effect.catchTags({
                PdsWriteRejected: ({ code }) =>
                  Effect.fail(XrpcServer.error(code)),
                PdsRepositoryError: logWriteFailure,
              }),
            );
        }),
      { errorStatus: { ...writeStatus, RecordAlreadyExists: 409 } },
    )
    .handle(
      putRecord,
      ({ input }) =>
        Effect.gen(function* () {
          const repository = yield* writableRepository(input.repo, "put", [
            input,
          ]);

          const post = yield* validatedPost(input);

          return yield* repository
            .put(post, input)
            .pipe(Effect.catch(handleMutationFailure));
        }),
      { errorStatus: writeStatus },
    )
    .handle(
      deleteRecord,
      ({ input }) =>
        Effect.gen(function* () {
          const repository = yield* writableRepository(input.repo, "delete", [
            input,
          ]);

          return yield* repository
            .remove(input)
            .pipe(Effect.catch(handleMutationFailure));
        }),
      { errorStatus: writeStatus },
    )
    .handle(
      getRecord,
      ({ params }) =>
        Effect.gen(function* () {
          const repository = yield* readableRepository(params.repo);

          const record =
            params.collection === PostCollection
              ? yield* repository.getRecord(params.rkey, params.cid)
              : Option.none();

          if (Option.isNone(record))
            return yield* Effect.fail(XrpcServer.error("RecordNotFound"));

          return record.value;
        }).pipe(
          Effect.catchTag("PdsRepositoryError", (error) =>
            Effect.logError("PDS record read failed", error).pipe(
              Effect.andThen(
                Effect.fail(XrpcServer.error("InternalServerError")),
              ),
            ),
          ),
        ),
      {
        errorStatus: {
          InvalidRequest: 400,
          RecordNotFound: 400,
          InternalServerError: 500,
        },
      },
    )
    .handle(
      listRecords,
      ({ params }) =>
        Effect.gen(function* () {
          const repository = yield* readableRepository(params.repo);

          if (params.collection !== PostCollection) return { records: [] };

          return yield* repository.listRecords(
            params.limit,
            params.cursor,
            params.reverse,
          );
        }).pipe(
          Effect.catchTag("PdsRepositoryError", (error) =>
            Effect.logError("PDS record listing failed", error).pipe(
              Effect.andThen(
                Effect.fail(XrpcServer.error("InternalServerError")),
              ),
            ),
          ),
        ),
      { errorStatus: { InvalidRequest: 400, InternalServerError: 500 } },
    )
    .handle(
      Sync.getRepoStatus,
      ({ params }) =>
        Effect.gen(function* () {
          const repository = yield* PdsRepository;

          if (params.did !== repository.did)
            return yield* Effect.fail(XrpcServer.error("RepoNotFound"));

          return { did: params.did, active: true };
        }),
      { errorStatus: { RepoNotFound: 404 } },
    )
    .handle(
      getRepo,
      ({ params }) =>
        Effect.gen(function* () {
          const repository = yield* PdsRepository;

          if (params.did !== repository.did)
            return yield* Effect.fail(XrpcServer.error("RepoNotFound"));

          if (params.since !== undefined)
            return yield* Effect.fail(
              XrpcServer.error("InvalidRequest", {
                message: "This PDS serves full repository snapshots.",
              }),
            );

          const snapshot = yield* repository.snapshot;

          if (Option.isNone(snapshot))
            return yield* Effect.fail(XrpcServer.error("RepoNotFound"));

          return {
            body: Stream.make(snapshot.value),
            contentLength: snapshot.value.byteLength,
          };
        }).pipe(
          Effect.catchTag("PdsRepositoryError", (error) =>
            Effect.logError("PDS repository export failed", error).pipe(
              Effect.andThen(
                Effect.fail(XrpcServer.error("InternalServerError")),
              ),
            ),
          ),
        ),
      {
        errorStatus: {
          RepoNotFound: 404,
          RepoTakendown: 403,
          RepoSuspended: 403,
          RepoDeactivated: 403,
          InvalidRequest: 400,
          InternalServerError: 500,
        },
      },
    )
    .handle(
      subscribeRepos,
      ({ params }) =>
        Stream.unwrap(
          Effect.map(PdsRepository, (repository) =>
            repository.events(params.cursor).pipe(
              Stream.map((payload) => commitMessage({ payload })),
              Stream.mapError((error) =>
                XrpcServer.error(
                  Predicate.isTagged(error, "PdsFutureCursor")
                    ? "FutureCursor"
                    : "InternalServerError",
                ),
              ),
            ),
          ),
        ),
      { traceFrame: traceCommitFrame("pds", "PdsRepository.sendCommit") },
    ),
);
