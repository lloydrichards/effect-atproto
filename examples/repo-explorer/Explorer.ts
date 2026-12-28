import {
  AtUri,
  Identity,
  Repo,
  Syntax,
  XrpcClient,
} from "@effect-atproto/core";
import { Effect, Match, Option, Schema, Stdio, Stream } from "effect";
import { Argument, CliError, Command, Flag } from "effect/cli";

const describeAccount = Effect.fn("Explorer.describeAccount")(function* (
  handle: string,
) {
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

  return { handle: account.handle, did, origin, collections: repo.collections };
});

const writeJsonLines = Effect.fnUntraced(function* <E, R>(
  results: Stream.Stream<Schema.JsonObject, E, R>,
) {
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.JsonObject));

  const stdio = yield* Stdio.Stdio;

  return yield* results.pipe(
    Stream.mapEffect((value: Schema.JsonObject) => encode(value)),
    Stream.map((line) => line + "\n"),
    Stream.run(stdio.stdout()),
  );
});

export const explorer = Command.make(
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
      const summary = yield* describeAccount(handle);

      if (Option.isNone(collection))
        return yield* writeJsonLines(Stream.succeed(summary));

      const nsid = collection.value;

      if (!summary.collections.includes(nsid))
        return yield* new CliError.UserError({
          cause: nsid,
          userMessage: "Collection not listed by PDS",
        });

      const records = Repo.streamRecords(Repo.listRecords(Schema.JsonObject), {
        origin: summary.origin,
        params: {
          repo: summary.did,
          collection: nsid,
          limit: Math.min(limit, 100),
        },
      });

      const parseUri = Schema.decodeOption(AtUri.RecordPartsFromString);

      return yield* writeJsonLines(
        records.pipe(
          Stream.take(limit),
          Stream.tap(({ uri }) => {
            const parts = parseUri(uri);

            if (
              Option.isNone(parts) ||
              parts.value.repo !== summary.did ||
              parts.value.collection !== nsid
            )
              return Effect.fail(
                new CliError.UserError({
                  cause: uri,
                  userMessage:
                    "PDS returned a record outside the requested repository or collection",
                }),
              );

            return Effect.void;
          }),
        ),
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
);
