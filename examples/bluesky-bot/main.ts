import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Post } from "@effect-atproto/bsky";
import { Repo, type Syntax, XrpcClient } from "@effect-atproto/core";
import { Array, Console, Effect, Redacted } from "effect";
import {
  Argument,
  CliConfig,
  CliError,
  Command,
  Flag,
  GlobalFlag,
} from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { login } from "./session";

const collection = "app.bsky.feed.post";

const read = Repo.getRecord(Post.PlainTextRecord);

const verificationFailed =
  "Post returned a receipt but verification failed. Inspect the record before retrying.";

const verify = Effect.fn("Bot.verify")(function* ({
  origin,
  repo,
  text,
  receipt,
}: {
  readonly origin: string;
  readonly repo: Syntax.Did;
  readonly text: string;
  readonly receipt: Post.Receipt;
}) {
  const { uri, cid, rkey, createdAt } = receipt;

  const record = yield* XrpcClient.query(read, {
    origin,
    params: { repo, collection, rkey, cid },
  }).pipe(
    Effect.mapError(
      (cause) =>
        new CliError.UserError({
          cause: Redacted.make(cause),
          userMessage: verificationFailed,
        }),
    ),
  );

  if (
    record.uri !== uri ||
    record.cid !== cid ||
    record.value.text !== text ||
    record.value.createdAt !== createdAt
  )
    return yield* new CliError.UserError({
      cause: "RecordMismatch",
      userMessage: verificationFailed,
    });

  return yield* Console.log("Verified.");
});

const sessionMessages = {
  Settings:
    "Set BSKY_PDS to an HTTPS origin and supply BSKY_TEST_HANDLE, BSKY_TEST_DID and BSKY_APP_PASSWORD (xxxx-xxxx-xxxx-xxxx).",
  Login: "Login failed. Check the PDS, test handle and app password.",
  AccountMismatch: "Login did not match the active test account. No post sent.",
};

const publish = Effect.fn("Bot.publish")(
  function* (text: string) {
    const { origin, repo, client } = yield* login.pipe(
      Effect.mapError(
        (cause) =>
          new CliError.UserError({
            cause,
            userMessage: sessionMessages[cause.reason],
          }),
      ),
    );

    const receipt = yield* Post.create({
      origin,
      repo,
      text,
    }).pipe(
      Effect.provideService(XrpcClient.Client, client),
      Effect.mapError(
        (cause) =>
          new CliError.UserError({
            cause: Redacted.make(cause),
            userMessage:
              "Write unconfirmed. Check the test account before retrying.",
          }),
      ),
    );

    yield* Console.log(receipt.uri, receipt.cid);

    return yield* verify({ origin, repo, text, receipt });
  },
  Effect.scoped,
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
);

const bot = Command.make(
  "bun start",
  {
    text: Argument.String("text").pipe(Argument.withSchema(Post.Text)),
    publish: Flag.Boolean("publish").pipe(
      Flag.withDefault(false),
      Flag.withDescription("Publish once using the configured test account"),
    ),
  },
  (options) =>
    options.publish
      ? publish(options.text)
      : Console.log("Dry run", options.text),
).pipe(
  Command.withDescription(
    "Preview one plain-text Bluesky post. No network access unless --publish is set.",
  ),
  Command.provide(XrpcClient.Client.layer),
);

BunRuntime.runMain(
  bot.pipe(
    Command.run({ version: "dev" }),
    Effect.provideService(CliConfig.CliConfig, {
      builtIns: Array.filter(
        GlobalFlag.BuiltIns,
        (flag) => flag !== GlobalFlag.Completions,
      ),
    }),
    Effect.provide([BunServices.layer, FetchHttpClient.layer]),
  ),
  { disableErrorReporting: true },
);
