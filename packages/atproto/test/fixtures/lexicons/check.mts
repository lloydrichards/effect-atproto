// https://atproto.com/specs/lexicon — exercise the generated contracts in a clean installation.
import { Data, Predicate, Result, Schema } from "effect";
import { LexCbor } from "effect-atproto";
import { endpoints } from "./Operations.js";
import { endpoints as bodyless } from "./Bodyless.js";
import { collections } from "./Collections.js";
import { collections as follows } from "./Follow.js";

class ContractFailure extends Data.TaggedError("ContractFailure")<{
  readonly message: string;
}> {}

function check(ok: boolean, contract: string) {
  if (!ok)
    Result.getOrThrow(Result.fail(new ContractFailure({ message: contract })));
}

const query = endpoints["com.example.query"];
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

const cid = Result.getOrThrow(
  Schema.decodeResult(LexCbor.CidLinkFromString)(
    "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
  ),
);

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

const link = { $type: "com.example.link", url: "https://example.com" };

const items = [
  { $type: "com.example.entry#image", alt: "image" },
  link,
  { $type: "com.example.note", text: "post" },
  { $type: "com.example.future" },
];

check(valid({ ...record, items }), "Open union with local and external tags");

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

const follow = follows["com.example.follow"];
const subject = Schema.is(follow.record);

check(
  subject({ $type: follow.nsid, subject: "did:example:alice" }) &&
    !subject({ $type: follow.nsid, subject: "alice" }),
  "Standalone DID format",
);
