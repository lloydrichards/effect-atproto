// check-package.sh stages this beside the official output in a separate install.
import assert from "node:assert/strict";
import { Result, Schema, String as Text } from "effect";
import * as official from "./official/com/example.ts";
import { status } from "./official/dev/lloydrichards/statusphere.ts";
import { collections as statuses } from "../client/Statusphere.js";
import { endpoints } from "../client/generated/Operations.js";

// XRPC binds declared fields only. The official parser also retains the extra key.
const query = endpoints["com.example.query"];
const defaults = { limit: 10, include: false, order: "new" };
const extra = { cursor: "next" };

assert.deepEqual(official.query.$params.parse(extra, { strict: true }), {
  ...defaults,
  ...extra,
});

assert.deepEqual(
  Schema.decodeUnknownResult(query.params)(extra),
  Result.succeed(defaults),
);

const record = statuses[status.$nsid].record;

const value = {
  $type: status.$nsid,
  status: "👩🏽‍💻",
  createdAt: "2024-02-29T00:00:00Z",
};

// A single grapheme can still exceed the UTF-8 byte limit.
for (const [text, accepted] of [
  [value.status, true],
  ["😊😊", false],
  ["😊" + Text.repeat("\u0301", 14), true],
  ["a" + Text.repeat("\u0301", 16), false],
]) {
  const input = { ...value, status: text };
  assert.equal(
    status.main.safeParse(input, { strict: true }).success,
    accepted,
    text,
  );
  assert.equal(
    Result.isSuccess(Schema.decodeUnknownResult(record)(input)),
    accepted,
    text,
  );
}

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
