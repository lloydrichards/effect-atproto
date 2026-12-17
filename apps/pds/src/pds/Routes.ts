/**
 * Mounts the protected post write and the public repo event stream.
 */
import {
  CurrentAccount,
  RequireAccount,
  XrpcServer,
  type Xrpc,
} from "@repo/atproto";
import { subscribeRepos } from "@repo/domain/RepoStream";
import { Data, Effect, Layer, Predicate, Schema, Stream } from "effect";
import {
  CreatePostScope,
  createRecord,
  PdsApi,
  PostCollection,
  TextPost,
} from "./Contract.js";
import { PdsRepository } from "./Repository.js";

const decodePost = Schema.decodeUnknownEffect(TextPost);

const { "#commit": commitMessage } =
  Data.taggedEnum<Xrpc.SubscriptionMessage<typeof subscribeRepos>>();

const Handlers = XrpcServer.handlers(PdsApi, (builder) =>
  builder
    .handle(
      createRecord,
      ({ input }) =>
        Effect.gen(function* () {
          const account = yield* CurrentAccount;
          const repository = yield* PdsRepository;

          if (
            input.repo !== repository.did ||
            account.did !== repository.did ||
            !account.scopes.includes(CreatePostScope)
          )
            return yield* Effect.fail(XrpcServer.error("Forbidden"));

          if (input.collection !== PostCollection)
            return yield* Effect.fail(
              XrpcServer.error("InvalidRequest", {
                message: "This PDS accepts text posts.",
              }),
            );

          if (input.validate === false)
            return yield* Effect.fail(
              XrpcServer.error("InvalidRequest", {
                message: "This PDS requires record validation.",
              }),
            );

          const post = yield* decodePost(input.record, {
            onExcessProperty: "error",
          }).pipe(
            Effect.mapError(() =>
              XrpcServer.error("InvalidRequest", {
                message: "Expected a text-only post with a valid createdAt.",
              }),
            ),
          );

          return yield* repository
            .create(post, input.rkey, input.swapCommit)
            .pipe(
              Effect.catchTags({
                PdsWriteRejected: ({ code }) =>
                  Effect.fail(XrpcServer.error(code)),
                PdsRepositoryError: (error) =>
                  Effect.logError("PDS post write failed", error).pipe(
                    Effect.andThen(
                      Effect.fail(XrpcServer.error("InternalServerError")),
                    ),
                  ),
              }),
            );
        }),
      {
        errorStatus: {
          Forbidden: 403,
          InvalidRequest: 400,
          InvalidSwap: 400,
          RecordAlreadyExists: 409,
          RepoBusy: 409,
          InternalServerError: 500,
        },
      },
    )
    .handle(subscribeRepos, ({ params }) =>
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
    ),
);

/** Supply the PDS repository and an account verifier to mount the routes. */
export const PdsRoutes = XrpcServer.layer(PdsApi).pipe(
  Layer.provide([Handlers, RequireAccount.layer]),
);
