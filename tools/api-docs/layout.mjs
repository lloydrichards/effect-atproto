import { Array as Arr, Record as Rec, String as Text } from "effect";

// Keep the site's reading order separate from the SDK's editor documentation.
// A missing symbol should fail generation instead of silently losing an entry.
const groups = {
  AtUri: {
    Construction: ["record"],
    Schemas: ["Record", "RecordParts", "RecordPartsFromString"],
  },
  Car: {
    Operations: ["read", "write"],
    Types: ["Archive", "Block"],
    Errors: ["DecodeError", "EncodeError"],
  },
  Identity: {
    Resolution: ["Resolver", "ResolverOptions", "ResolvedIdentity"],
    "DID documents": ["DidDocument", "parseWebDid", "pdsOrigin", "signingKeys"],
    "XRPC descriptors": ["resolveHandleQuery"],
    Errors: ["ResolutionError", "ResolutionReason"],
  },
  LexCbor: {
    Codec: ["from"],
    "CID links": [
      "CidLinkInput",
      "CidLink",
      "CidLinkFromString",
      "CidLinkEquivalence",
    ],
  },
  Lexicon: {
    Schemas: [
      "collection",
      "Collection",
      "CollectionDefinition",
      "isCollection",
      "object",
      "ObjectCodec",
      "openUnion",
      "jsonOpenUnion",
      "typedObject",
      "TypedObject",
    ],
    "JSON values": [
      "JsonObject",
      "JsonValue",
      "JsonLink",
      "blob",
      "BlobRef",
      "BlobOptions",
    ],
    "Native values": [
      "NativeValue",
      "NativeArray",
      "NativeObject",
      "NativeBytes",
      "NativeLink",
      "nativeBlob",
      "NativeBlobRef",
      "nativeTypedObject",
      "nativeOpenUnion",
    ],
  },
  BrowserOAuth: {
    Services: ["layer", "BrowserSession"],
    Configuration: ["Options"],
  },
  NodeOAuth: {
    Services: ["layer", "Store"],
    Configuration: ["Options", "Grant"],
  },
  OAuth: {
    Sessions: [
      "Sessions",
      "SessionId",
      "LoginOptions",
      "LoginReceipt",
      "SignOutResult",
    ],
    Adapters: ["Adapter", "matchesGrant", "Account"],
    Errors: ["LoginError", "RestoreError", "StoreError"],
  },
  LexiconGenerator: {
    Documents: ["Document", "DocumentFromJsonString", "Source"],
    Generation: ["readSource", "readDirectory", "generate", "GenerateOptions"],
    Validation: ["check", "Check", "CheckSite"],
    Errors: ["GenerationError", "GenerationReason"],
  },
  SignedRepo: {
    Services: ["Repository", "Signer"],
    Snapshots: [
      "BlockView",
      "Snapshot",
      "RecoveredSnapshot",
      "Head",
      "RecordPage",
      "StoredRecord",
    ],
    Writes: [
      "RecordInput",
      "RecordWrite",
      "RecordValue",
      "Keypair",
      "StagedBatch",
      "StagedBlocks",
      "StagedCreate",
      "StagedUpdate",
      "StagedWrite",
    ],
    Diffs: ["RepoDiff", "CreateDiff", "RecordOperation"],
    Errors: [
      "BackendUnavailable",
      "SigningError",
      "SigningReason",
      "VerificationError",
      "DuplicatePath",
      "RepositoryError",
      "RecordAlreadyExists",
      "RecordNotFound",
    ],
  },
  Sync: {
    Downloads: ["getBlob", "getRepo"],
    Repositories: ["getLatestCommit", "getRepoStatus", "listRepos"],
    Subscriptions: ["subscribeRepos"],
  },
  Tid: {
    Generation: ["Generator", "Order"],
    Schemas: ["PartsFromString"],
  },
  Xrpc: {
    Queries: ["query", "Query", "QueryOptions"],
    Procedures: ["procedure", "Procedure", "ProcedureOptions"],
    Subscriptions: [
      "subscription",
      "Subscription",
      "SubscriptionOptions",
      "SubscriptionMessage",
    ],

    "Byte streams": ["bytes", "Bytes", "ByteBody"],
    "JSON bodies": ["json", "Json"],
  },
  XrpcServer: {
    Routing: [
      "group",
      "Group",
      "RequireAccount",
      "Request",
      "Handler",
      "layer",
    ],
    Accounts: [
      "CurrentAccount",
      "AccountVerifier",
      "AccountRequest",
      "VerifiedAccount",
      "VerifiedAccountRequest",
    ],
    Errors: [
      "error",
      "DeclaredError",
      "AccountChallenge",
      "AccountVerifierUnavailable",
    ],
  },
  XrpcClient: {
    Operations: ["query", "procedure", "subscribe"],
    Services: ["Client", "Query", "Procedure", "Subscribe"],
    Sessions: [
      "fromSession",
      "SessionClient",
      "SessionRouting",
      "SessionQuery",
      "SessionProcedure",
      "Session",
    ],
    Errors: [
      "UnaryError",
      "RequestError",
      "TransportError",
      "RemoteError",
      "ResponseError",
      "SubscriptionError",
      "SessionOriginError",
      "SessionTransportError",
    ],
  },
  Repo: {
    "Read records": [
      "describeRepo",
      "getRecord",
      "listRecords",
      "streamRecords",
    ],
    Collections: ["endpoints", "Endpoints", "Endpoint"],
    "Write records": [
      "createRecord",
      "putRecord",
      "deleteRecord",
      "applyWrites",
      "uploadBlob",
    ],
    Errors: ["RepeatedCursor"],
  },
};

const profile = ["Read a public Bluesky profile", "/docs/tutorials/profile"];
const feed = ["Fetch recent posts", "/docs/tutorials/feed"];
const subscribe = ["Follow repository changes", "/docs/tutorials/subscribe"];
const resolve = ["Resolve a handle", "/docs/how-to/resolve-handle"];
const record = ["Read a repository record", "/docs/how-to/read-record"];
const find = ["Find and call an operation", "/docs/how-to/find-operation"];

const serve = [
  "Serve a typed query of your own",
  "/docs/tutorials/serve-query",
];

const decode = [
  "Decode post records from repository events",
  "/docs/how-to/apply-posts",
];

const resume = [
  "Resume a consumer after a disconnect",
  "/docs/how-to/resume-consumer",
];

const verify = [
  "Persist and verify a repository update",
  "/docs/tutorials/verify-update",
];

const errors = ["Handle XRPC errors", "/docs/how-to/xrpc-errors"];

const descriptors = [
  "How a client and server share a query",
  "/docs/explanation/xrpc",
];

const guides = {
  Car: [decode],
  Identity: [resolve, record],
  LexCbor: [decode],
  Lexicon: [record, feed, descriptors],
  Repo: [record, find],
  SignedRepo: [verify],
  Sync: [subscribe, resume],
  AtUri: [record],
  Syntax: [resolve, record],
  Tid: [record],
  Xrpc: [descriptors, profile, feed],
  XrpcClient: [profile, find, errors, descriptors],
  XrpcServer: [serve, descriptors, errors],
};

function orderSections(name, sections) {
  if (name === "Syntax") {
    return Arr.map(sections, (section) => ({
      ...section,
      category: Text.endsWith(section.title, "(type alias)")
        ? "Decoded types"
        : "Schemas",
    }));
  }

  const order = groups[name];

  if (!order) return sections;

  const remaining = Map.groupBy(sections, (section) => section.name);

  const sorted = Arr.flatMap(Rec.toEntries(order), ([category, members]) =>
    Arr.flatMap(members, (member) => {
      const entries = remaining.get(member);

      if (!entries)
        throw new Error(`Unknown reference entry ${name}.${member}`);

      remaining.delete(member);

      return Arr.map(entries, (section) => ({ ...section, category }));
    }),
  );

  if (remaining.size) {
    throw new Error(
      `Missing ${name} category for ${Arr.join([...remaining.keys()], ", ")}`,
    );
  }

  return sorted;
}

export function layout(name, sections) {
  return { sections: orderSections(name, sections), related: guides[name] };
}
