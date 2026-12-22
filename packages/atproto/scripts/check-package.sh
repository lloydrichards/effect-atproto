#!/usr/bin/env bash
set -euo pipefail

if (( $# > 1 )) || [[ $# == 1 && $1 != --discovery ]]; then
  echo 'Usage: check-package.sh [--discovery]' >&2
  exit 1
fi

package_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
consumer_dir="$(mktemp -d)"
trap 'rm -rf -- "$consumer_dir"' EXIT

cd "$package_dir"
archive=$(npm pack --silent --pack-destination "$consumer_dir")
backend=$(node -p 'require("./package.json").peerDependencies["@atproto/repo"]')
tsc="$package_dir/../../node_modules/.bin/tsc"

install_consumer() {
  mkdir "$consumer_dir/$1"
  cd "$consumer_dir/$1"
  shift
  echo '{"private":true,"type":"module"}' > package.json
  npm install --ignore-scripts --no-audit --no-fund --no-save "../$archive" "$@"
}

install_consumer client
for file in LICENSE README.md GUIDE.md CHANGELOG.md dist/index.js dist/index.d.ts; do
  test -s "node_modules/effect-atproto/$file"
done
node --input-type=module <<'EOF'
import assert from "node:assert/strict";
import pkg from "./node_modules/effect-atproto/package.json" with { type: "json" };

assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
assert.deepEqual(Object.keys(pkg.peerDependencies).filter(name => !pkg.peerDependenciesMeta?.[name]?.optional), ["effect"]);
EOF
if find node_modules -type d \( -name "@atproto" -o -name "multiformats" \) -print -quit | grep -q .; then
  echo "Unexpected @atproto or multiformats dependency in the clean client install" >&2
  exit 1
fi

# Give exported examples stable names so the live probe runs the published code.
node --input-type=module <<'EOF'
import { readFileSync, writeFileSync } from "node:fs";

for (const doc of ["README", "GUIDE"]) {
  const markdown = readFileSync(`node_modules/effect-atproto/${doc}.md`, "utf8");
  let count = 0;
  for (const [, code] of markdown.matchAll(/^```ts\r?\n([\s\S]*?)^```\r?$/gm)) {
    const name = /^export const (\w+)\b/m.exec(code)?.[1] ?? String(count);
    writeFileSync(`example-${doc}-${name}.mts`, code, { flag: "wx" });
    count++;
  }
  if (!count) throw new Error(`No TypeScript examples in ${doc}.md`);
}
EOF

if [[ ${1:-} == --discovery ]]; then
  cat > discovery.mjs <<'EOF'
import assert from "node:assert/strict";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { XrpcClient } from "effect-atproto";
import { describe } from "./example-GUIDE-describe.mts";
import { isActive } from "./example-GUIDE-isActive.mts";
import { inspect } from "./example-GUIDE-inspect.mts";
import { readTwoPages } from "./example-GUIDE-readTwoPages.mts";
import { downloadBlob } from "./example-GUIDE-downloadBlob.mts";

const [, , origin, handle, did, inactiveDid, cid] = process.argv;
const discovery = Effect.gen(function* () {
  const repo = yield* describe(origin, handle);
  assert.equal(repo.did, did);
  assert.equal(repo.handle, handle);
  assert.ok(repo.collections.includes("com.example.file"));

  const { status, commit } = yield* inspect(origin, repo.did);
  assert.equal(status.active, true);
  assert.ok(commit);
  assert.equal(yield* isActive(origin, inactiveDid), false);

  // The combined rows alone can't distinguish two single-item pages from one full page.
  const pages = [];
  const repos = yield* readTwoPages(origin, 1).pipe(
    Effect.provideService(FetchHttpClient.Fetch, async (input, init) => {
      const response = await fetch(input, init);
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname === "/xrpc/com.atproto.sync.listRepos") {
        const page = await response.clone().json();
        pages.push({ url, page });
      }
      return response;
    }),
  );
  assert.equal(pages.length, 2);
  for (const { url, page } of pages) {
    assert.equal(url.origin, origin);
    assert.deepEqual(url.searchParams.getAll("limit"), ["1"]);
    assert.equal(page.repos.length, 1);
  }
  const [first, second] = pages;
  assert.equal(first.url.searchParams.has("cursor"), false);
  assert.ok(first.page.cursor);
  assert.deepEqual(second.url.searchParams.getAll("cursor"), [first.page.cursor]);

  assert.deepEqual(repos.map((entry) => entry.did), [did, inactiveDid]);
  assert.equal(repos[0].active, true);
  assert.equal(repos[0].head, commit.cid);
  assert.equal(repos[0].rev, status.rev);
  assert.equal(repos[1].active, false);
  assert.equal(repos[1].status, "deactivated");

  const chunks = [];
  const write = (chunk) => Effect.sync(() => { chunks.push(chunk); });
  const rejected = yield* Effect.flip(
    downloadBlob(origin, repo.did, cid, () => false, write),
  );
  assert.equal(rejected, "Unexpected blob type or length");
  assert.deepEqual(chunks, []);
  const blob = yield* downloadBlob(
    origin, repo.did, cid,
    (type, size) => type === "application/octet-stream" && size === 3,
    write,
  );
  assert.equal(blob.contentType, "application/octet-stream");
  assert.deepEqual(Buffer.concat(chunks), Buffer.from([1, 2, 3]));
});
const layer = XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer));
await Effect.runPromise(discovery.pipe(Effect.provide(layer)));
EOF
  bun run --cwd "$package_dir/../../test/reference-pds" probe:sync "$PWD"
  exit 0
fi

cat > consumer.mts <<'EOF'
import { Context, Effect, Layer, Schema, SchemaGetter } from "effect";
import { FetchHttpClient } from "effect/http";
import { type CidLink, Collection, LexCbor, Lexicon, Repo, SignedRepo, Sync, Xrpc, XrpcBody, XrpcClient } from "effect-atproto";

const link = LexCbor.from(LexCbor.CidLink);
const hex = "d82a5825000171122071d8c9321428a923e42e25900bf53ea4ddf1060dfdfb4b86ca444063aeacda67";
const wire = Schema.decodeSync(Schema.Uint8ArrayFromHex)(hex);
const cid: CidLink = Schema.decodeSync(link)(wire);
if (cid.toString() !== "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4" ||
    Schema.encodeSync(Schema.Uint8ArrayFromHex)(Schema.encodeSync(link)(cid)) !== hex) {
  throw new Error("Unexpected CBOR link in the standalone client");
}

const profile = Collection.make("app.bsky.actor.profile", {
  key: Schema.Literal("self"),
  fields: { displayName: Schema.optionalKey(Schema.String) },
});
const { getRecord } = Repo.collection(profile);
const key: "self" = Schema.decodeUnknownSync(getRecord.params)({
  repo: "user.example.com", collection: profile.nsid, rkey: "self",
}).rkey;
const future = Schema.decodeUnknownSync(Lexicon.openUnion([]))({
  $type: "com.example.embed#future", caption: "retained",
});
if (key !== "self" || future.caption !== "retained" ||
    Repo.applyWrites.nsid !== "com.atproto.repo.applyWrites") {
  throw new Error("Unexpected collection or union behavior");
}

const endpoint: "com.atproto.sync.subscribeRepos" = Sync.subscribeRepos.nsid;
const info = Schema.decodeUnknownSync(Sync.subscribeRepos.message["#info"])({
  name: "OutdatedCursor",
});

if (endpoint !== "com.atproto.sync.subscribeRepos" || info.name !== "OutdatedCursor" ||
    typeof Repo.streamRecords !== "function") {
  throw new Error("Unexpected effect-atproto exports");
}

const error = await Effect.runPromise(
  SignedRepo.Repository.pipe(Effect.provide(SignedRepo.Repository.layer), Effect.flip),
);

if (error._tag !== "SignedRepositoryError" || !error.message.includes("@atproto/repo")) {
  throw new Error("Expected an actionable missing repository backend error");
}

// A consumer's response codec can require a service at the call site.
class Prefix extends Context.Service<Prefix, string>()("example/Prefix") {}
const handle = Schema.String.pipe(Schema.decode({
  decode: SchemaGetter.transformEffect(value => Effect.map(Prefix, prefix => prefix + value)),
  encode: SchemaGetter.passthrough(),
}));
const read = Xrpc.query("com.example.account.handle", { output: XrpcBody.json(handle) });
const result = await Effect.runPromise(
  Effect.gen(function* () {
    const client = yield* XrpcClient;
    return yield* client.query(read, { origin: "https://example.test" });
  }).pipe(
    Effect.provide(XrpcClient.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Effect.provideService(FetchHttpClient.Fetch, async () => Response.json("alice.test")),
    Effect.provideService(Prefix, "@"),
  ),
);
if (result !== "@alice.test") throw new Error("Response codec did not receive its service");
EOF

"$tsc" --noEmit --strict --module NodeNext --lib esnext,dom,dom.iterable consumer.mts example-*.mts
node consumer.mts

# A library must be able to publish inferred SDK types without private imports.
cat > library.mts <<'EOF'
import { type Car, Identity, Repo, Sync, type Syntax, XrpcClient } from "effect-atproto";

export const blockCid = (block: Car.Block) => block.cid;
export const lookup = Identity.resolveHandle;
export const describe = Repo.describeRepo;
export const status = Sync.getRepoStatus;
export const head = Sync.getLatestCommit;
export const list = Sync.listRepos;
export const download = Sync.getBlob;
export const readBlob = (origin: string, did: Syntax.Did, cid: string) =>
  XrpcClient.use((client) => client.query(Sync.getBlob, { origin, params: { did, cid } }));
EOF
"$tsc" --strict --module NodeNext --lib esnext,dom,dom.iterable \
  --declaration --emitDeclarationOnly --outDir published library.mts

cat > downstream.mts <<'EOF'
import type { Effect, Scope } from "effect";
import type { Car, Identity, LexCbor, Repo, Sync, XrpcBody, XrpcClient, XrpcError, XrpcResponseError } from "effect-atproto";
import { blockCid, lookup, describe, status, head, list, download, readBlob } from "./published/library.mjs";
import { downloadBlob } from "./example-GUIDE-downloadBlob.mts";

blockCid satisfies (block: Car.Block) => LexCbor.CidLink;
lookup satisfies typeof Identity.resolveHandle;
describe satisfies typeof Repo.describeRepo;
status satisfies typeof Sync.getRepoStatus;
head satisfies typeof Sync.getLatestCommit;
list satisfies typeof Sync.listRepos;
download satisfies typeof Sync.getBlob;
const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const origin = "https://example.test";
const cid = "bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe";
readBlob(origin, did, cid) satisfies Effect.Effect<
  XrpcBody.ByteBody<XrpcResponseError>, XrpcError, XrpcClient | Scope.Scope
>;

interface Disk { readonly _tag: "Disk" }
declare const write: (chunk: Uint8Array) => Effect.Effect<void, "DiskFull", Disk>;
const saved = downloadBlob(origin, did, cid, () => true, write);
"DiskFull" satisfies Effect.Error<typeof saved>;
({ _tag: "Disk" } as const) satisfies Effect.Services<typeof saved>;
EOF
"$tsc" --noEmit --allowImportingTsExtensions --strict --module NodeNext --lib esnext,dom,dom.iterable downstream.mts

# Generated imports resolve beside the published modules, as they do in the SDK.
fixtures="$package_dir/test/fixtures/lexicons"
cp -R node_modules/effect-atproto/dist generated
bun "$package_dir/scripts/lexicon-fixtures.mjs"
cp "$fixtures/check.mts" generated/
"$tsc" --strict --noUnusedLocals --module NodeNext --target es2022 --lib esnext,dom,dom.iterable generated/*.ts generated/check.mts
node generated/check.mjs

cat > browser.mjs <<'EOF'
import { Collection, Identity, Lexicon, Repo, SignedRepo, XrpcClient } from "effect-atproto";

export { Collection, Identity, Lexicon, Repo, SignedRepo, XrpcClient };
EOF

bun build browser.mjs --target=browser --outdir=dist

install_consumer server "@atproto/repo@$backend"
cat > server.mts <<'EOF'
import { Effect, Option } from "effect";
import { SignedRepo } from "effect-atproto";

const snapshot = await Effect.runPromise(
  Effect.gen(function* () {
    const repository = yield* SignedRepo.Repository;
    return yield* repository.open("did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", Option.none());
  }).pipe(Effect.provide(SignedRepo.Repository.layer)),
);
if (!Option.isNone(snapshot.head)) throw new Error("Expected an empty repository");
EOF
"$tsc" --noEmit --strict --module NodeNext --lib esnext,dom,dom.iterable server.mts
node server.mts
