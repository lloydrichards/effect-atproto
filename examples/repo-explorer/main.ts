import { Identity, Repo, Syntax, XrpcClient } from "@effect-atproto/core";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Array, Effect, Match, Option, Schema, Stdio, Stream } from "effect";
import {
  Argument,
  CliConfig,
  CliError,
  Command,
  Flag,
  GlobalFlag,
} from "effect/cli";
import { FetchHttpClient } from "effect/http";

const explorer = Command.make(
  "bun start",
  {
    handle: Argument.String("handle").pipe(
      Argument.withDescription("Account handle without @"),
    ),
    collection: Argument.String("collection").pipe(
      Argument.withDescription("Collection NSID to read"),
      Argument.withSchema(Syntax.Nsid),
      Argument.optional,
    ),
    limit: Flag.Int("limit").pipe(
      Flag.withSchema(Schema.Int.check(Schema.isGreaterThan(0))),
      Flag.withDefault(50),
      Flag.withDescription("Maximum records across all pages (default 50)"),
    ),
  },
  Effect.fn("Explorer.run")(
    function* ({ handle, collection, limit }) {
      const resolver = yield* Identity.Resolver;
      const account = yield* resolver.resolveHandle(handle);
      const pds = Identity.pdsOrigin(account.document);

      if (Option.isNone(pds))
        return yield* new CliError.UserError({
          cause: account.did,
          userMessage: "No usable PDS in DID document",
        });

      const origin = pds.value;
      const { did } = account;

      const repo = yield* XrpcClient.query(Repo.describeRepo, {
        origin,
        params: { repo: did },
      });

      if (repo.did !== did)
        return yield* new CliError.UserError({
          cause: repo.did,
          userMessage: "PDS returned a different repository DID",
        });

      if (
        Option.isSome(collection) &&
        !repo.collections.includes(collection.value)
      )
        return yield* new CliError.UserError({
          cause: collection.value,
          userMessage: "Collection not listed by PDS",
        });

      const results = Option.isNone(collection)
        ? Stream.succeed({
            handle: account.handle,
            did,
            origin,
            collections: repo.collections,
          })
        : Repo.streamRecords(Repo.listRecords(Schema.JsonObject), {
            origin,
            params: {
              repo: did,
              collection: collection.value,
              limit: Math.min(limit, 100),
            },
          }).pipe(Stream.take(limit));

      const encode = Schema.encodeEffect(
        Schema.fromJsonString(Schema.JsonObject),
      );

      const stdio = yield* Stdio.Stdio;

      return yield* results.pipe(
        Stream.mapEffect((value: Schema.JsonObject) => encode(value)),
        Stream.map((line) => line + "\n"),
        Stream.run(stdio.stdout()),
      );
    },
    Effect.mapError((cause) =>
      CliError.isCliError(cause)
        ? cause
        : new CliError.UserError({
            cause,
            userMessage: Match.valueTags(cause, {
              IdentityResolutionError: (e) => `Identity: ${e.reason._tag}`,
              XrpcRemoteError: (e) => `PDS HTTP ${e.status}: ${e.reason.code}`,
              RepoRepeatedCursor: () =>
                "The PDS repeated a cursor while listing records",
              XrpcRequestError: () => "Invalid PDS request",
              XrpcResponseError: () => "Invalid PDS response",
              XrpcTransportError: () => "PDS request failed",
              SchemaError: () => "Cannot encode the result as JSON",
              PlatformError: () => "Could not write to stdout",
            }),
          }),
    ),
  ),
).pipe(
  Command.withDescription(
    "List public collections or stream one collection as JSON lines.",
  ),
  Command.provide(Identity.Resolver.layer()),
  Command.provide(XrpcClient.Client.layer),
  Command.run({ version: "dev" }),
  // Shell completions would register globally for Bun itself.
  Effect.provideService(CliConfig.CliConfig, {
    builtIns: Array.filter(
      GlobalFlag.BuiltIns,
      (flag) => flag !== GlobalFlag.Completions,
    ),
  }),
  Effect.provide([BunServices.layer, FetchHttpClient.layer]),
);

BunRuntime.runMain(explorer, { disableErrorReporting: true });
