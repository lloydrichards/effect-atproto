import { Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Xrpc, XrpcClient } from "@effect-atproto/core";

export const origin = "https://public.api.bsky.app";

export const params = {
  actor: "bsky.app",
  filter: "posts_and_replies_only",
  limit: 5,
};

const Post = Schema.Struct({
  uri: Schema.String,
  cid: Schema.String,
  record: Schema.Struct({ text: Schema.String }),
});

export const getAuthorFeed = Xrpc.query("app.bsky.feed.getAuthorFeed", {
  params: Schema.Struct({
    actor: Schema.String,
    filter: Schema.String,
    limit: Schema.Int,
  }),
  output: Xrpc.json(
    Schema.Struct({ feed: Schema.Array(Schema.Struct({ post: Post })) }),
  ),
});

export const clientLayer = XrpcClient.Client.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

export const readFeed = XrpcClient.query(getAuthorFeed, {
  origin,
  params,
}).pipe(
  Effect.map((response) => response.feed),
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(FetchHttpClient.RequestInit, {
    credentials: "omit",
    redirect: "error",
  }),
  Effect.timeout("8 seconds"),
);
