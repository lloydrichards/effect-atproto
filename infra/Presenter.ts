/**
 * Run inside a demo PDS with Compose exec. Keep credentials in this process.
 */
import { BunRuntime, BunStdio } from "@effect/platform-bun";
import { FeedPost } from "@repo/domain/Post";
import { AtUri, Repo, Syntax, XrpcClient } from "@effect-atproto/core";
import {
  Config,
  Console,
  Data,
  DateTime,
  Effect,
  Layer,
  Redacted,
  Schema,
  Stdio,
} from "effect";
import { FetchHttpClient } from "effect/http";

const origin = "http://127.0.0.1:9001";
const posts = Repo.endpoints(FeedPost);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

class MissingCid extends Data.TaggedError("MissingCid") {
  override readonly message = "Expected a record CID.";
}

class InvalidCommand extends Data.TaggedError("InvalidCommand") {
  override readonly message =
    "Use list, create TEXT, edit RKEY TEXT or delete RKEY.";
}

const present = Effect.gen(function* () {
  const [action, first, text] = yield* (yield* Stdio.Stdio).args;
  const client = yield* XrpcClient.Client;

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

    const { rkey } = yield* Schema.decodeEffect(AtUri.RecordPartsFromString)(
      uri,
    );

    return { rkey, uri, cid };
  }

  if (first && ((action === "edit" && text) || action === "delete")) {
    const params = {
      ...target,
      rkey: yield* Schema.decodeEffect(Syntax.Tid)(first),
    };

    const { cid, value } = yield* client.query(posts.getRecord, {
      origin,
      params,
    });

    if (!cid) return yield* new MissingCid();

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

  return yield* new InvalidCommand();
});

BunRuntime.runMain(
  present.pipe(
    Effect.flatMap(encode),
    Effect.flatMap(Console.log),
    Effect.timeout("8 seconds"),
    Effect.provide([
      BunStdio.layer,
      XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer)),
    ]),
  ),
);
