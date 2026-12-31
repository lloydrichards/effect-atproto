// https://atproto.com/specs/lexicon — exercise the generated contracts in a clean installation.
import {
  Effect,
  pipe,
  Predicate,
  Result,
  Schema,
  String as Text,
} from "effect";
import { LexCbor, Repo, XrpcServer } from "effect-atproto";
import * as LexiconGenerator from "effect-atproto/lexicon-generator";
import { endpoints } from "./Operations.js";
import { endpoints as threads } from "./Thread.js";
import { endpoints as bodyless } from "./Bodyless.js";
import { collections } from "./Collections.js";
import { collections as follows } from "./Follow.js";
import { collections as statusphere } from "../Statusphere.js";

function check(ok: boolean, contract: string): asserts ok {
  Schema.asserts(Schema.Literal(true).annotate({ message: contract }), ok);
}

// A downstream package must be able to emit declarations for recursive endpoints.
export const query = endpoints["com.example.query"];

const getItem = endpoints["com.example.getItem"];
const output = getItem.output.schema;
const itemsApi = XrpcServer.group("items", getItem);

export const serve = (item: typeof output.Type.item) =>
  XrpcServer.layer<typeof itemsApi, never>(itemsApi, (builder) =>
    builder.handle(getItem, () => Effect.succeed({ item })),
  );

check(
  !Schema.is(output)({ item: { $type: "com.example.getItem#entry" } }) &&
    !Schema.is(output)({ item: { $type: "com.example.future", count: 0.5 } }),
  "Known variants require text and future variants require AT Protocol JSON",
);

for (const $type of ["com.example.getItem#entry", "com.example.future"]) {
  const response = Schema.decodeUnknownResult(output)({
    item: { $type, text: "hello", count: 3 },
    extra: true,
  });

  check(Result.isSuccess(response), "Decode a union-valued field");
  const { item, extra } = response.success;

  const roundTrip = Schema.encodeResult(output)({ item, extra }).pipe(
    Result.flatMap(Schema.decodeUnknownResult(output)),
  );

  check(
    Result.isSuccess(roundTrip) &&
      roundTrip.success.item.count === 3 &&
      roundTrip.success.extra === true,
    "Union and enclosing object retain JSON extensions",
  );
}

const accepts = Schema.is(query.output.schema);

check(
  Predicate.isTagged(query, "Query") &&
    accepts({ label: null }) &&
    accepts({ label: "ok", enabled: true }),
  "Required nullable label and optional enabled",
);

check(
  !accepts({}) && !accepts({ label: "ok", enabled: null }),
  "Missing label or null enabled",
);

const acceptsSignature = ($bytes: string) =>
  accepts({ label: null, signature: { $bytes } });

check(
  acceptsSignature("AQ==") &&
    acceptsSignature("AP8") &&
    !acceptsSignature("") &&
    !acceptsSignature("AQID") &&
    !acceptsSignature("**") &&
    !accepts({ label: null, signature: { $bytes: "AQ==", extra: true } }),
  "JSON bytes require valid base64 and count decoded bytes",
);

const tree = Schema.decodeUnknownResult(query.output.schema)({
  label: null,
  children: [{ label: "child", children: [{ label: "leaf" }] }],
});

check(
  Result.isSuccess(tree) &&
    tree.success.children?.[0]?.children?.[0]?.label === "leaf" &&
    !accepts({ label: null, children: [{ label: "child", children: [{}] }] }),
  "Recursive children require a label at every depth",
);

export const getThread = threads["com.example.getThread"];

const thread = getThread.output.schema;
const post = { $type: "com.example.thread#post", text: "Reply" };

const reply = (leaf: Schema.JsonObject) => ({
  ...post,
  replies: [{ ...post, replies: [leaf] }],
});

const blocked = { $type: "com.example.thread#blocked" };
const nested = reply({ ...blocked, parent: post });
const decoded = Schema.decodeUnknownResult(thread)(nested);

check(
  Result.isSuccess(decoded) &&
    decoded.success.replies?.[0]?.$type === post.$type &&
    Schema.is(thread)(reply({ $type: "com.example.thread#future" })) &&
    !Schema.is(thread)(reply({ ...blocked, parent: blocked })) &&
    !Schema.is(thread)(reply({ $type: post.$type })) &&
    !Schema.is(thread)(reply({ text: "Missing tag" })),
  "Tagged replies require the discriminator and the known member fields at every depth",
);

const procedure = bodyless["com.example.nothing"];

check(
  Predicate.isTagged(procedure, "Procedure") &&
    !("input" in procedure) &&
    !("output" in procedure),
  "Bodyless procedure",
);

check(
  endpoints["com.example.download"].output.mediaType ===
    "application/vnd.ipld.car",
  "CAR download",
);

const stream = endpoints["com.example.stream"];
const params = Schema.is(stream.params);

check(
  Predicate.isTagged(stream, "Subscription") &&
    params({}) &&
    params({ cursor: 5 }) &&
    !params({ cursor: 1.5 }),
  "Optional integer cursor",
);

check(stream.errors[0] === "FutureCursor", "Declared subscription error");

const info = Schema.is(stream.message["#info"]);

check(info({ name: "Other" }), "Future info names are allowed");

check(!info({}) && !info({ name: 42 }), "Info requires a string name");

const decodedCid = Schema.decodeResult(LexCbor.CidLinkFromString)(
  "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
);

check(Result.isSuccess(decodedCid), "Valid fixture CID");

const cid = decodedCid.success;

const commit = Schema.is(stream.message["#commit"]);
const blocks = new Uint8Array(400);

check(
  commit({ blocks, op: { cid } }) &&
    commit({ blocks: Uint8Array.of(1), op: { cid: null } }),
  "Native bytes and nullable CID",
);

check(
  !commit({ blocks, op: {} }) && !commit({ blocks, op: { cid: "invalid" } }),
  "Required native CID field",
);

check(
  !commit({ blocks: new Uint8Array(0), op: { cid } }) &&
    !commit({ blocks: new Uint8Array(401), op: { cid } }),
  "Byte length bounds",
);

const entry = collections["com.example.entry"];
const valid = Schema.is(entry.record);
const record = { $type: entry.nsid };

check(
  valid(record) && valid({ ...record, items: null }),
  "Optional nullable record items",
);

const link = {
  $type: "com.example.link",
  url: "https://example.com",
  language: "de-CH",
};

const file = {
  $type: "blob",
  ref: { $link: "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe" },
  mimeType: "image/png",
  size: 2_000_000,
};

const image = { $type: "com.example.entry#image", alt: "image", file };

const items = [
  image,
  link,
  { $type: "com.example.note", text: "post" },
  { $type: "com.example.future" },
];

check(valid({ ...record, items }), "Open union with local and external tags");

const withImage = (blob: typeof file) =>
  valid({ ...record, items: [{ ...image, file: blob }] });

check(
  !withImage({ ...file, size: file.size + 1 }) &&
    !withImage({ ...file, mimeType: "video/mp4" }) &&
    !withImage({ ...file, ref: { $link: cid.toString() } }),
  "An image requires a raw CID, an image MIME type and at most 2 MB",
);

check(
  !valid({ ...record, items: [{ ...link, url: "/relative" }] }) &&
    !valid({ ...record, items: [{ ...link, language: "de-CH-1901-1901" }] }),
  "A referenced link validates both its URI and language tag",
);

check(
  !valid({ ...record, items: [{ $type: "com.example.entry#image" }] }) &&
    !valid({ ...record, items: [{ $type: "com.example.note" }] }),
  "Known tags require their fields",
);

check(
  !valid({ ...record, items: [{ $type: link.$type }] }),
  "The external main definition requires a URL",
);

check(
  !valid({ ...record, items: [{ ...link, $type: "com.example.link#main" }] }),
  "Canonical external main tag",
);

const singleton = Schema.is(entry.key);
const anyKey = Schema.is(collections["com.example.any"].key);
const nsid = Schema.is(collections["com.example.nsid"].key);
const tid = Schema.is(collections["com.example.note"].key);

check(singleton("self") && !singleton("other"), "Literal record key");

check(anyKey("custom:key") && !anyKey(".."), "Arbitrary record key");

check(nsid("com.example.entry") && !nsid("self"), "NSID record key");

check(tid("3jzfcijpj2z2a") && !tid("self"), "TID record key");

const note = collections["com.example.note"];
const create = Repo.endpoints(note).createRecord;

const noteInput = {
  repo: "alice.example.com",
  collection: note.nsid,
  record: { $type: note.nsid, text: "Hello" },
} satisfies typeof create.input.schema.Type;

check(
  Schema.is(create.input.schema)(noteInput),
  "Generated TID collections can omit the key on create",
);

const any = collections["com.example.any"];
const anyCreate = Repo.endpoints(any).createRecord.input.schema;

check(
  Schema.is(anyCreate)({
    repo: "alice.example.com",
    collection: any.nsid,
    record: { $type: any.nsid },
  } satisfies typeof anyCreate.Type),
  "An unrestricted collection allows the server to choose a key",
);

const createEntry = Repo.endpoints(entry).createRecord.input.schema;

const missing = {
  repo: "alice.example.com",
  collection: entry.nsid,
  record,
} as const;

// @ts-expect-error -- The generated singleton requires the literal key on create.
missing satisfies typeof createEntry.Type;

check(!Schema.is(createEntry)(missing), "A singleton requires an explicit key");

const follow = follows["com.example.follow"];
const subject = Schema.is(follow.record);

check(
  subject({ $type: follow.nsid, subject: "did:example:alice" }) &&
    !subject({ $type: follow.nsid, subject: "alice" }),
  "Standalone DID format",
);

const status = statusphere["dev.lloydrichards.statusphere.status"];

export const build = LexiconGenerator.readDirectory("lexicons").pipe(
  Effect.flatMap(LexiconGenerator.generate),
);

export const compileDocument = (document: LexiconGenerator.Document) =>
  pipe([document], LexiconGenerator.generate);

const statuses = pipe(status, Repo.endpoints);
const acceptsStatus = Schema.is(statuses.createRecord.input.schema);
const decodeStatus = status.record.pipe(Schema.decodeUnknownResult);

const statusRecord: typeof status.record.Type = {
  $type: status.nsid,
  status: "👩🏽‍💻",
  createdAt: "2026-01-01T00:00:00Z",
};

check(
  Result.isSuccess(decodeStatus(statusRecord)) &&
    Result.isFailure(decodeStatus({ ...statusRecord, status: "xx" })),
  "Generated record schema decodes a single grapheme",
);

const canPost = (emoji: string) =>
  acceptsStatus({
    repo: "alice.example.com",
    collection: status.nsid,
    record: {
      $type: status.nsid,
      status: emoji,
      createdAt: "2026-01-01T00:00:00Z",
    },
  });

check(
  canPost("👩🏽‍💻") && !canPost("") && !canPost("😊😊"),
  "Exactly one grapheme",
);

const atLimit = "😊" + Text.repeat("\u0301", 14);

check(canPost(atLimit) && !canPost(atLimit + "\u0301"), "32 UTF-8 bytes");
