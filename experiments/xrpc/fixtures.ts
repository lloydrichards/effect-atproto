import { Schema } from "effect";

export const origin = "https://xrpc.example.test";
export const json = "application/json";

export function xrpcPath(nsid: string) {
  return `/xrpc/${nsid}` as const;
}

// Transport-focused projections of the pinned Lexicons listed in the OKF note.
export const queryLabels = {
  nsid: "com.atproto.label.queryLabels",
  defaultLimit: 50,
  query: Schema.Struct({
    uriPatterns: Schema.Array(Schema.String),
    sources: Schema.optionalKey(Schema.Array(Schema.String)),
    limit: Schema.optionalKey(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 250 })),
    ),
    cursor: Schema.optionalKey(Schema.String),
  }),
  output: Schema.Struct({
    cursor: Schema.optionalKey(Schema.String),
    labels: Schema.Array(
      Schema.Struct({
        src: Schema.String,
        uri: Schema.String,
        val: Schema.String,
        cts: Schema.String,
      }),
    ),
  }),
};

export const updateHandle = {
  nsid: "com.atproto.identity.updateHandle",
  input: Schema.Struct({ handle: Schema.String }),
};

export const createRecord = {
  nsid: "com.atproto.repo.createRecord",
  input: Schema.Struct({
    repo: Schema.String,
    collection: Schema.String,
    record: Schema.Record(Schema.String, Schema.Json),
  }),
  output: Schema.Struct({ uri: Schema.String, cid: Schema.String }),
};

export const getRepo = {
  nsid: "com.atproto.sync.getRepo",
  query: Schema.Struct({
    did: Schema.String,
    since: Schema.optionalKey(Schema.String),
  }),
  mediaType: "application/vnd.ipld.car",
  errors: Schema.Literals([
    "RepoNotFound",
    "RepoTakendown",
    "RepoSuspended",
    "RepoDeactivated",
  ]),
};

export const uploadBlob = {
  nsid: "com.atproto.repo.uploadBlob",
  mediaType: "*/*",
  output: Schema.Struct({
    blob: Schema.Struct({
      $type: Schema.Literal("blob"),
      ref: Schema.Struct({ $link: Schema.String }),
      mimeType: Schema.String,
      size: Schema.Int,
    }),
  }),
};

export const getBlob = {
  nsid: "com.atproto.sync.getBlob",
  mediaType: "*/*",
  query: Schema.Struct({ did: Schema.String, cid: Schema.String }),
};

export const errorEnvelope = Schema.Struct({
  error: Schema.String,
  message: Schema.optionalKey(Schema.String),
});

export const declaredRepoError = Schema.Struct({
  ...errorEnvelope.fields,
  error: getRepo.errors,
});
