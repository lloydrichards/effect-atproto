import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Post } from "@effect-atproto/bsky";
import { Repo, Syntax, XrpcClient } from "@effect-atproto/core";
import {
  Array,
  Console,
  DateTime,
  Effect,
  Schema,
  String as Str,
} from "effect";
import { Argument, CliConfig, Command, Flag, GlobalFlag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { failure, login } from "./session";

const collection = "app.bsky.feed.post";

const read = Repo.getRecord(
  Schema.Struct({
    $type: Schema.Literal(collection),
    text: Post.Text,
    createdAt: Syntax.Datetime,
  }),
);

const verificationFailed =
  "Post returned a receipt but verification failed. Inspect the record before retrying.";

const publish = Effect.fn("Bot.publish")(
  function* (text: string) {
    const { origin, repo, client } = yield* login;
    const createdAt = DateTime.formatIso(yield* DateTime.now);

    const { uri, cid } = yield* Post.create({
      origin,
      repo,
      text,
      createdAt,
    }).pipe(
      Effect.provideService(XrpcClient.Client, client),
      Effect.mapError(() =>
        failure("Write unconfirmed. Check the test account before retrying."),
      ),
    );

    yield* Console.log(uri, cid);

    const rkey = Str.slice(uri, `at://${repo}/${collection}/`.length);

    const record = yield* XrpcClient.query(read, {
      origin,
      params: { repo, collection, rkey, cid },
    }).pipe(Effect.mapError(() => failure(verificationFailed)));

    if (
      record.uri !== uri ||
      record.cid !== cid ||
      record.value.text !== text ||
      record.value.createdAt !== createdAt
    )
      return yield* failure(verificationFailed);

    return yield* Console.log("Verified.");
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
  Command.provide(XrpcClient.layer),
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
