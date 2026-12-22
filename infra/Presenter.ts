/**
 * Run inside a demo PDS with Compose exec. Keep credentials in this process.
 */
import { BunRuntime } from "@effect/platform-bun";
import { FeedPost } from "@repo/domain/Post";
import { Repo, Syntax, XrpcClient } from "effect-atproto";
import {
  Config,
  Console,
  DateTime,
  Effect,
  Layer,
  Redacted,
  Schema,
  String as Text,
} from "effect";
import { FetchHttpClient } from "effect/http";

const origin = "http://127.0.0.1:9001";
const posts = Repo.collection(FeedPost);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const present = Effect.gen(function* () {
  const [action, first, text] = process.argv.slice(2);
  const client = yield* XrpcClient;

  const repo = yield* Schema.decodeUnknownEffect(Syntax.Did)(
    yield* Config.NonEmptyString("PDS_DID"),
  );

  const token = yield* Config.Redacted("PDS_WRITE_TOKEN");
  const target = { repo, collection: FeedPost.nsid };

  const authenticated = Effect.provideService(FetchHttpClient.RequestInit, {
    headers: { authorization: `Bearer ${Redacted.value(token)}` },
    redirect: "error",
  });

  if (action === "list")
    return yield* client.query(posts.listRecords, { origin, params: target });

  if (action === "create" && first) {
    const record = {
      $type: FeedPost.nsid,
      text: first,
      createdAt: DateTime.formatIso(yield* DateTime.now),
    };

    const { uri, cid } = yield* client
      .procedure(posts.createRecord, {
        origin,
        input: { ...target, record },
      })
      .pipe(authenticated);

    return { rkey: Text.split(uri, "/").at(-1), uri, cid };
  }

  if (first && ((action === "edit" && text) || action === "delete")) {
    const params = { ...target, rkey: first };

    const { cid, value } = yield* client.query(posts.getRecord, {
      origin,
      params,
    });

    if (!cid) return yield* Effect.fail("Expected a record CID.");

    const input = { ...params, swapRecord: cid };

    if (action === "delete")
      return yield* client
        .procedure(posts.deleteRecord, { origin, input })
        .pipe(authenticated);

    if (text)
      return yield* client
        .procedure(posts.putRecord, {
          origin,
          input: { ...input, record: { ...value, text } },
        })
        .pipe(authenticated);
  }

  return yield* Effect.fail(
    "Use list, create TEXT, edit RKEY TEXT or delete RKEY.",
  );
});

BunRuntime.runMain(
  present.pipe(
    Effect.flatMap(encode),
    Effect.flatMap(Console.log),
    Effect.timeout("8 seconds"),
    Effect.provide(XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer))),
  ),
);
