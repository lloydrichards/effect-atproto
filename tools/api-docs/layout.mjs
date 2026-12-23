import { Array as Arr, Record as Rec, String as Text } from "effect";

// Keep the site's reading order separate from the SDK's editor documentation.
// A missing symbol should fail generation instead of silently losing an entry.
const groups = {
  Car: {
    Operations: ["read", "write"],
    Types: ["Archive", "Block"],
    Errors: ["DecodeError", "EncodeError"],
  },
  Collection: {
    Constructors: ["make"],
  },
  Identity: {
    Resolution: ["Resolver", "ResolverOptions", "ResolvedIdentity"],
    "DID documents": ["DidDocument", "parseWebDid", "pdsOrigin", "signingKeys"],
    "XRPC descriptors": ["resolveHandle"],
    Errors: ["ResolutionError"],
  },
  LexCbor: {
    Codec: ["from"],
    "CID links": ["CidLink", "CidLinkFromString"],
  },
  Lexicon: {
    Schemas: ["openUnion", "typedObject"],
  },
  SignedRepo: {
    Services: ["Repository"],
    Snapshots: [
      "Snapshot",
      "RecoveredSnapshot",
      "Head",
      "RecordPage",
      "StoredRecord",
    ],
    Writes: ["SigningKey", "StagedCreate", "StagedUpdate", "StagedWrite"],
    Diffs: ["RepoDiff", "CreateDiff", "RecordOperation"],
    Errors: ["RepositoryError", "RecordAlreadyExists", "RecordNotFound"],
  },
  Sync: {
    Downloads: ["getBlob", "getRepo"],
    Repositories: ["getLatestCommit", "getRepoStatus", "listRepos"],
    Subscriptions: ["subscribeRepos"],
  },
  Tid: {
    Generation: ["Generator"],
    Schemas: ["Tid", "PartsFromString"],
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
  },
  XrpcBody: {
    "Byte streams": ["bytes", "Bytes", "ByteBody"],
    "JSON bodies": ["json", "Json"],
  },
  XrpcGroup: {
    Contracts: ["make", "Group"],
  },
  XrpcServer: {
    Routing: ["handlers", "layer"],
    Errors: ["error", "DeclaredError"],
  },
  XrpcSession: {
    Sessions: ["client", "Client", "Session"],
    Errors: ["OriginError", "TransportError"],
  },
  RequireAccount: {
    Middleware: ["RequireAccount", "CurrentAccount"],
    Verification: [
      "AccountVerifier",
      "AccountRequest",
      "VerifiedAccount",
      "VerifiedAccountRequest",
    ],
    Errors: ["AccountChallenge", "AccountVerifierUnavailable"],
  },
  XrpcClient: {
    Services: ["XrpcClient"],
    Errors: [
      "XrpcRequestError",
      "XrpcTransportError",
      "XrpcRemoteError",
      "XrpcResponseError",
      "XrpcSubscriptionError",
    ],
    Types: ["XrpcError"],
  },
  Repo: {
    "Read records": [
      "describeRepo",
      "getRecord",
      "listRecords",
      "streamRecords",
    ],
    Collections: ["collection"],
    "Write records": [
      "createRecord",
      "putRecord",
      "deleteRecord",
      "applyWrites",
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
  Collection: [record],
  Identity: [resolve, record],
  LexCbor: [decode],
  Lexicon: [record, feed],
  LexiconJson: [record, descriptors],
  Repo: [record, find],
  RequireAccount: [descriptors],
  SignedRepo: [verify],
  Sync: [subscribe, resume],
  Syntax: [resolve, record],
  Tid: [record],
  Xrpc: [descriptors, profile, feed],
  XrpcBody: [descriptors, feed],
  XrpcClient: [profile, find, errors, descriptors],
  XrpcGroup: [serve, descriptors],
  XrpcServer: [serve, descriptors, errors],
  XrpcSession: [errors, find],
};

function orderSections(name, sections) {
  if (name === "Syntax" || name === "LexiconJson") {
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
