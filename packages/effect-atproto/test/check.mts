// https://atproto.com/specs/lexicon — exercise the generated contracts in a clean installation.
import {
  Effect,
  Equal,
  pipe,
  Predicate,
  Result,
  Schema,
  String as Text,
} from "effect";
import { LexCbor, Repo, XrpcServer } from "effect-atproto";
import * as LexiconGenerator from "effect-atproto/lexicon-generator";
import { endpoints } from "./Operations.js";
import * as Native from "./Native.js";
import * as Definitions from "./Fragments.js";
import {
  collections as checkedRecords,
  endpoints as checkedQueries,
} from "./Checked.js";
import { endpoints as threads } from "./Thread.js";
import { endpoints as jsonTrees } from "./tree-json.js";
import { endpoints as nativeTrees } from "./tree-native.js";
import { visits } from "./visits.js";
import { endpoints as bodyless } from "./Bodyless.js";
import { collections, endpoints as notes } from "./Collections.js";
import { collections as follows } from "./Follow.js";
import { collections as statusphere } from "../Statusphere.js";

function check(ok: boolean, contract: string): asserts ok {
  Schema.asserts(Schema.Literal(true).annotate({ message: contract }), ok);
}

// A downstream package must be able to emit declarations for recursive endpoints.
export const query = endpoints["com.example.query"];

const defaults = Schema.decodeUnknownResult(query.params)({});

check(Result.isSuccess(defaults), "Decode omitted query parameters");

defaults.success satisfies { limit: 5 | 10 | 20; order: "new" | "old" };

const alternate = {
  limit: 5,
  order: "old",
} satisfies typeof query.params.Encoded;

const selected = Schema.decodeResult(query.params)(alternate);

check(
  Result.isSuccess(selected) &&
    selected.success.limit === 5 &&
    selected.success.order === "old",
  "Explicit enum choices override query defaults",
);

check(
  defaults.success.limit === 10 &&
    defaults.success.order === "new" &&
    !Schema.is(query.params)({ ...defaults.success, limit: 11 }) &&
    !Schema.is(query.params)({ ...defaults.success, order: "other" }),
  "Closed integer and string enums apply to query parameters with defaults",
);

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

// Both branches share the same recursive child. Only the tagged branch
// should run its field check, even when collecting every validation error.
const right = { $type: "com.example.tree#right", value: "leaf" };
const chainLength = 10;
let chain: Schema.JsonObject = right;

for (let i = 1; i < chainLength; i++) chain = { ...right, child: chain };

for (const trees of [jsonTrees, nativeTrees]) {
  const schema = trees["com.example.tree"].output.schema;

  const before = visits;
  const decoded = Schema.decodeUnknownResult(schema, { errors: "all" })(chain);

  check(
    Result.isSuccess(decoded) && visits - before === chainLength,
    "Decode each branch once",
  );

  const encoded = Schema.encodeResult(schema, { errors: "all" })(
    decoded.success,
  );

  check(
    Result.isSuccess(encoded) && visits - before === chainLength * 2,
    "Encode each branch once",
  );
}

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
const noteBody = notes["com.example.getNote"].output.schema;

const featured = {
  $type: note.nsid,
  text: "Featured",
  version: 0,
  draft: false,
  kind: "note",
  extra: { count: 1 },
} satisfies typeof noteBody.Type;

const decodedEntry = Schema.decodeUnknownResult(entry.record)({
  ...record,
  featured,
});

check(
  Result.isSuccess(decodedEntry) &&
    decodedEntry.success.featured?.$type === note.nsid &&
    Schema.is(noteBody)(featured),
  "A direct record reference works in an XRPC body and a nested field",
);

decodedEntry.success.featured satisfies {
  version?: 0;
  draft?: false;
  kind?: "note";
};

const roundTripEntry = Schema.encodeResult(entry.record)(
  decodedEntry.success,
).pipe(Result.flatMap(Schema.decodeUnknownResult(entry.record)));

check(
  Result.isSuccess(roundTripEntry) &&
    Schema.is(Schema.Struct({ count: Schema.Literal(1) }))(
      roundTripEntry.success.featured?.extra,
    ),
  "A referenced record retains JSON extensions",
);

for (const [reason, invalid] of [
  ["missing tag", { text: "Missing tag" }],
  ["noncanonical tag", { ...featured, $type: "com.example.note#main" }],
  ["missing text", { $type: note.nsid }],
  ["integer const", { ...featured, version: 1 }],
  ["boolean const", { ...featured, draft: true }],
  ["string const", { ...featured, kind: "reply" }],
  ["malformed extension", { ...featured, extra: { $bytes: "invalid!" } }],
  ["malformed text", { ...featured, text: "\ud800" }],
] as const) {
  check(
    Result.isFailure(Schema.decodeUnknownResult(noteBody)(invalid)),
    `Direct record reference rejects ${reason}`,
  );
}

check(
  !valid({ ...record, featured: { text: "Missing tag" } }),
  "A nested record reference requires its tag",
);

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

// The guide's application filters run inside ordinary presence and tag rules.
const checkedQuery = checkedQueries["com.example.checked"];

const modes = Schema.decodeUnknownResult(checkedQuery.params)({
  "x-mode": "a",
});

check(Result.isSuccess(modes), "An x- property name remains a query field");

modes.success satisfies { "x-mode"?: "a" | "b" };

check(
  !Schema.is(checkedQuery.params)({ "x-mode": "b" }),
  "Application filters narrow a query enum",
);

const checkedBody = checkedQuery.output.schema;
const treeTag = "com.example.checked#tree";
const checkedNote = checkedRecords["com.example.checkedNote"];
const noteValue = { $type: checkedNote.nsid, text: 'a"b' };

const validBody = {
  tree: { name: null, children: [{ name: "child" }] },
  choice: { $type: treeTag },
  note: noteValue,
  extra: true,
};

check(
  Schema.is(checkedBody)(validBody) &&
    Schema.is(checkedNote.record)(noteValue) &&
    !Schema.is(checkedNote.record)({ ...noteValue, extra: true }),
  "Checks allow nullable fields, required tags and unchecked outer extensions",
);

for (const invalid of [
  { tree: { children: [{ name: "1" }] } },
  { tree: { $type: treeTag } },
  { choice: { $type: treeTag, extra: true } },
  { choice: { $type: "com.example.checked#tree-1" } },
  { note: { ...noteValue, extra: true } },
  { note: { ...noteValue, text: "ab" } },
]) {
  check(
    Result.isFailure(Schema.decodeUnknownResult(checkedBody)(invalid)) &&
      Result.isFailure(Schema.encodeUnknownResult(checkedBody)(invalid)),
    "Checks reject invalid recursive objects and tagged references in both directions",
  );
}

export const nativeQuery = Native.endpoints["com.example.query"];
export const nativeNote = Native.collections["com.example.checkedNote"];
const nativeBody = Native.endpoints["com.example.checked"].output.schema;
const bytes = { $bytes: "AP8=" };

const taggedTree = { $type: "com.example.checked#tree-1", count: 2 };

check(
  Schema.is(checkedBody)({ choice: taggedTree }) &&
    Schema.is(nativeBody)({ choice: taggedTree }) &&
    !Schema.is(nativeBody)({ choice: { $type: taggedTree.$type } }),
  "Keep hyphens in wire tags and validate known variants",
);

let deepTree: Schema.Json = {};

for (let depth = 0; depth < 500; depth++) deepTree = { children: [deepTree] };

check(
  Result.isFailure(Schema.decodeUnknownResult(nativeBody)({ tree: deepTree })),
  "Report a schema failure for excessively deep declared references",
);

const wireNote = {
  ...noteValue,
  bytes,
  link: { $link: cid.toString() },
  file,
  data: { bytes },
};

const wireBody = {
  note: wireNote,
  choice: { $type: "com.example.future#variant-1", bytes },
  extra: { bytes },
};

const native = Schema.decodeUnknownResult(nativeBody)(wireBody);

check(
  Result.isSuccess(native) && native.success.note !== undefined,
  "Decode a native record reference",
);

const decodedNote = native.success.note;

decodedNote satisfies {
  bytes?: Uint8Array;
  link?: LexCbor.CidLink;
  file?: { ref: LexCbor.CidLink };
};

check(
  decodedNote.bytes?.[1] === 255 &&
    decodedNote.link?.equals(cid) === true &&
    decodedNote.file?.ref.toString() === file.ref.$link &&
    Predicate.isUint8Array(decodedNote.data?.["bytes"]),
  "Native record fields decode bytes, links, blobs and unknown data",
);

check(
  Predicate.isUint8Array(native.success.choice?.["bytes"]) &&
    Equal.equals(native.success["extra"], { bytes: Uint8Array.of(0, 255) }),
  "Future members and outer extensions decode nested bytes",
);

check(
  Schema.is(nativeNote.record.schema.fields.bytes)(decodedNote.bytes) &&
    Schema.is(nativeNote.record)(decodedNote) &&
    Schema.is(checkedNote.record)(wireNote) &&
    !Schema.is(nativeNote.record)({ ...decodedNote, extra: true }) &&
    !Schema.is(nativeNote.record)({
      ...decodedNote,
      bytes: new Uint8Array(3),
    }) &&
    !Schema.is(nativeBody)({ ...native.success, note: wireNote }),
  "Native record metadata, bounds and application checks",
);

const encodedBody = Schema.encodeResult(nativeBody)(native.success);

check(
  Result.isSuccess(encodedBody) &&
    encodedBody.success.note !== undefined &&
    Equal.equals(encodedBody.success, wireBody),
  "Encoding restores the referenced record, future member and outer extension",
);

encodedBody.success.note satisfies {
  bytes?: { $bytes: string };
  link?: { $link: string };
};

const child = Schema.decodeUnknownResult(nativeQuery.output.schema)({
  label: null,
  children: [{ label: "child", signature: bytes }],
});

check(
  Result.isSuccess(child) &&
    child.success.children?.[0]?.signature?.[1] === 255,
  "Recursive references decode native bytes",
);

for (const invalid of [
  { ...wireNote, extra: true },
  { ...wireNote, bytes: { $bytes: "" } },
  { ...wireNote, file: { ...file, mimeType: "image" } },
]) {
  check(
    Result.isFailure(Schema.decodeUnknownResult(nativeNote.record)(invalid)) &&
      Result.isFailure(
        Schema.decodeUnknownResult(nativeBody)({ note: invalid }),
      ),
    "The collection and its reference enforce the same checks",
  );
}

check(
  Result.isFailure(Schema.decodeUnknownResult(nativeBody)(Uint8Array.of(42))),
  "An all-optional generated object rejects a byte array",
);

const fragments = Definitions.fragments;
const item = fragments["com.example.defs#item-1"];
const label = fragments["com.example.defs#label"];

const exampleItem = {
  mode: "post",
  child: { mode: "reply", signature: bytes },
};

check(
  !("endpoints" in Definitions) &&
    !("collections" in Definitions) &&
    Schema.is(fragments["com.example.defs#mode"])("post") &&
    !Schema.is(fragments["com.example.defs#mode"])("unknown") &&
    Schema.is(item)(exampleItem) &&
    Schema.is(item)({ ...exampleItem, $type: "com.example.defs#item-1" }) &&
    !Schema.is(item)({ ...exampleItem, $type: "com.example.defs#mode" }) &&
    Schema.is(label)("abc") &&
    !Schema.is(label)("123"),
  "Export standalone definitions with canonical names, literal choices and checks",
);

const nativeItem = Native.fragments["com.example.defs#item-1"];
const decodedItem = Schema.decodeUnknownResult(nativeItem)(exampleItem);

check(
  Result.isSuccess(decodedItem) &&
    decodedItem.success.child?.signature?.[1] === 255 &&
    Schema.is(Native.fragments["com.example.object"])(child.success) &&
    !Schema.is(Native.fragments["com.example.checked#tree"])({ extra: true }) &&
    Schema.is(Native.fragments["com.example.checked#tree-1"])({ count: 1 }),
  "Use the native JSON representation and the direct reference checks for fragments",
);

const commitFragment = Native.fragments["com.example.stream#commit"];

const wireCommit = {
  blocks: bytes,
  op: { cid: { $link: cid.toString() } },
};

const jsonCommit = Schema.decodeUnknownResult(commitFragment)(wireCommit);

check(
  Result.isSuccess(jsonCommit) &&
    jsonCommit.success.blocks[1] === 255 &&
    jsonCommit.success.op.cid?.equals(cid) === true,
  "Decode a subscription fragment from JSON",
);

const json = Schema.encodeResult(commitFragment)(jsonCommit.success);

const cbor = Schema.encodeResult(
  Native.endpoints["com.example.stream"].message["#commit"],
)(jsonCommit.success);

check(
  Result.isSuccess(json) && Equal.equals(json.success, wireCommit),
  "The JSON fragment restores byte and link wrappers",
);

check(
  Result.isSuccess(cbor) &&
    Equal.equals(cbor.success, { blocks: Uint8Array.of(0, 255), op: { cid } }),
  "The subscription keeps native bytes and links for CBOR",
);
