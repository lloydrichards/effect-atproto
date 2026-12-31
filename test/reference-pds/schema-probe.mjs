// check-package.sh stages this beside the official output in a separate install.
import assert from "node:assert/strict";
import { jsonToLex } from "@atproto/lex";
import { Result, Schema, String as Text } from "effect";
import * as official from "./official/com/example.ts";
import { status } from "./official/dev/lloydrichards/statusphere.ts";
import { collections as statuses } from "../client/Statusphere.js";
import { collections } from "../client/generated/Collections.js";
import { collections as follows } from "../client/generated/Follow.js";
import { endpoints } from "../client/generated/Operations.js";
import { endpoints as threads } from "../client/generated/Thread.js";

// Effect retains wire JSON. Compare native CIDs and bytes on the official
// side so base64 padding alone cannot cause a mismatch.
function compare(schema, reference, cases) {
  const decode = Schema.decodeUnknownResult(schema);
  const encode = Schema.encodeResult(schema);

  for (const [label, input, accepted, expected = input] of cases) {
    const result = decode(input);
    const other = reference.safeParse(jsonToLex(input), { strict: true });

    assert.equal(other.success, accepted, label + " (official)");
    assert.equal(Result.isSuccess(result), accepted, label + " (Effect)");

    if (accepted) {
      assert.deepEqual(
        other.value,
        jsonToLex(expected),
        label + " (official value)",
      );

      assert.deepEqual(result.success, expected, label + " (Effect value)");

      assert.deepEqual(
        encode(result.success),
        Result.succeed(expected),
        label + " (re-encoded)",
      );
    }
  }
}

const query = endpoints["com.example.query"];
const defaults = { limit: 10, include: false, order: "new" };

compare(query.params, official.query.$params, [
  ["omitted defaults", {}, true, defaults],
  ["partial defaults", { limit: 1 }, true, { ...defaults, limit: 1 }],
  ["explicit values", { limit: 20, include: true, order: "" }, true],
  ["below minimum", { limit: 0 }, false],
  ["above maximum", { limit: 21 }, false],
  ["null does not default", { include: null }, false],
  ["wrong scalar type", { order: 0 }, false],
]);

// XRPC binds only declared URL fields. The reference parser keeps extra keys.
const extra = { cursor: "next" };

assert.deepEqual(official.query.$params.parse(extra, { strict: true }), {
  ...defaults,
  ...extra,
});

assert.deepEqual(
  Schema.decodeUnknownResult(query.params)(extra),
  Result.succeed(defaults),
);

compare(query.output.schema, official.query.$output.schema, [
  [
    "canonical optional tag",
    { $type: "com.example.object", label: null },
    true,
  ],
  ["wrong optional tag", { $type: "com.example.other", label: null }, false],
  ["required nullable", { label: null }, true],
  ["missing required field", {}, false],
  [
    "recursive reference",
    { label: "parent", children: [{ label: null }] },
    true,
  ],
  ["invalid child", { label: "parent", children: [{}] }, false],
  [
    "extension on referenced object",
    { label: null, future: { flag: true } },
    true,
  ],
  [
    "nested extension",
    { label: "parent", children: [{ label: "", extra: 2 }] },
    true,
  ],
  ["one decoded byte", { label: "", signature: { $bytes: "AA==" } }, true],
  ["two decoded bytes", { label: "", signature: { $bytes: "AAE=" } }, true],
  ["empty bytes", { label: "", signature: { $bytes: "" } }, false],
  ["three decoded bytes", { label: "", signature: { $bytes: "AAEC" } }, false],
]);

compare(
  endpoints["com.example.inspect"].output.schema,
  official.inspect.$output.schema,
  [
    ["inline output extension", { ok: true, future: 1 }, true],
    ["invalid declared property", { ok: 1 }, false],
    [
      "identifier formats",
      {
        ok: true,
        actor: "did:example:alice",
        uri: "at://alice.example/com.example.note/self",
        cid: "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4",
        handle: "alice.example",
        collection: "com.example.note",
        key: "self",
        tid: "3jzfcijpj2z2a",
      },
      true,
    ],
    ["invalid actor", { ok: true, actor: "alice" }, false],
    ["invalid AT URI", { ok: true, uri: "https://example.com" }, false],
    ["invalid CID", { ok: true, cid: "123" }, false],
    ["invalid handle", { ok: true, handle: "alice" }, false],
    ["invalid NSID", { ok: true, collection: "example" }, false],
    ["invalid record key", { ok: true, key: ".." }, false],
    ["invalid TID", { ok: true, tid: "self" }, false],
  ],
);

const post = { $type: "com.example.thread#post", text: "hello" };
const blocked = { $type: "com.example.thread#blocked" };
const future = { $type: "com.example.thread#future", value: 1 };

compare(
  threads["com.example.getThread"].output.schema,
  official.getThread.$output.schema,
  [
    ["closed root", future, false],
    ["open nested variant", { ...post, replies: [future] }, true],
    [
      "known nested variant",
      { ...post, replies: [{ $type: post.$type }] },
      false,
    ],
    [
      "mutual recursion",
      { ...post, parent: { ...blocked, parent: post } },
      true,
    ],
    [
      "closed recursive union",
      { ...post, parent: { ...blocked, parent: future } },
      false,
    ],
  ],
);

const item = (value) => ({ $type: "com.example.entry", items: [value] });

const link = {
  $type: "com.example.link",
  url: "https://example.org",
  language: "de-CH",
};

const blob = {
  $type: "blob",
  ref: { $link: "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe" },
  mimeType: "image/png",
  size: 2_000_000,
};

const image = (file) =>
  item({ $type: "com.example.entry#image", alt: "test", file });

compare(collections["com.example.entry"].record, official.entry.main, [
  ["external main and string references", item(link), true],
  ["invalid URI", item({ ...link, url: "/relative" }), false],
  ["invalid language", item({ ...link, language: "x" }), false],
  ["external record", item({ $type: "com.example.note", text: "ok" }), true],
  ["invalid external record", item({ $type: "com.example.note" }), false],
  ["image at size limit", image(blob), true],
  ["image above size limit", image({ ...blob, size: blob.size + 1 }), false],
  ["invalid media type", image({ ...blob, mimeType: "video/mp4" }), false],
  ["missing blob link", image({ ...blob, ref: {} }), false],
]);

const subject = (did) => ({ $type: "com.example.follow", subject: did });

compare(follows["com.example.follow"].record, official.follow.main, [
  ["valid DID", subject("did:example:alice"), true],
  ["invalid DID", subject("alice"), false],
]);

const record = statuses[status.$nsid].record;

const value = {
  $type: status.$nsid,
  status: "👩🏽‍💻",
  createdAt: "2024-02-29T00:00:00Z",
};

const atLimit = "😊" + Text.repeat("\u0301", 14);

compare(record, status.main, [
  ["multi-code-point emoji", value, true],
  ["unknown record fields", { ...value, future: ["x"] }, true],
  ["composed grapheme", { ...value, status: "e\u0301" }, true],
  ["empty status", { ...value, status: "" }, false],
  ["two graphemes", { ...value, status: "😊😊" }, false],
  ["unpaired surrogate", { ...value, status: "\ud800" }, false],
  ["32 UTF-8 bytes", { ...value, status: atLimit }, true],
  [
    "33 UTF-8 bytes",
    { ...value, status: "a" + Text.repeat("\u0301", 16) },
    false,
  ],
  ["missing offset", { ...value, createdAt: "2024-02-29T00:00:00" }, false],
  [
    "timezone offset",
    { ...value, createdAt: "2024-02-29T01:00:00+01:00" },
    true,
  ],
]);

// RFC 3339 section 5.7 constrains February to 28 days in non-leap years.
const invalidDate = { ...value, createdAt: "2026-02-29T00:00:00Z" };

assert.equal(
  status.main.safeParse(invalidDate, { strict: true }).success,
  true,
);

assert.equal(
  Result.isFailure(Schema.decodeUnknownResult(record)(invalidDate)),
  true,
);
