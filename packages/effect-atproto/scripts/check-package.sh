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
effect=$(node -p 'require("./package.json").peerDependencies.effect')
tsc="$package_dir/../../node_modules/.bin/tsc"

install_consumer() {
  mkdir "$consumer_dir/$1"
  cd "$consumer_dir/$1"
  shift
  echo '{"private":true,"type":"module"}' > package.json
  npm install --ignore-scripts --no-audit --no-fund --no-save "../$archive" "$@"
}

install_consumer client "effect@$effect"
if grep -r -n '@effect-atproto/' node_modules/effect-atproto; then
  echo "A private workspace name leaked into the packed SDK" >&2
  exit 1
fi
for file in LICENSE README.md GUIDE.md CHANGELOG.md dist/index.js dist/index.d.ts; do
  test -s "node_modules/effect-atproto/$file"
done
node --input-type=module - "$package_dir" <<'EOF'
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as sdk from "effect-atproto";
import * as bsky from "effect-atproto/bsky";
assert.deepEqual(Object.keys(bsky), ["Post", "Profile"]);
for (const name of Object.keys(bsky)) {
  assert.equal(await import("effect-atproto/bsky/" + name), bsky[name]);
}
import pkg from "./node_modules/effect-atproto/package.json" with { type: "json" };

const modules = [
  "AtUri", "Car", "Identity", "LexCbor", "Lexicon", "Repo", "SignedRepo",
  "Sync", "Syntax", "Tid", "Xrpc", "XrpcClient", "XrpcServer",
];
assert.equal(pkg.name, "effect-atproto");
assert.equal(pkg.publishConfig.access, "public");
assert.equal(pkg.peerDependenciesMeta["@atproto/repo"].optional, true);
assert.deepEqual(Object.keys(sdk), modules);
assert.deepEqual(Object.keys(pkg.exports).sort(), [
  ".", ...modules.map(name => "./" + name), "./bsky", "./bsky/Post", "./bsky/Profile",
  "./lexicon-generator", "./oauth", "./oauth/browser", "./oauth/node",
]);
for (const name of modules) {
  assert.equal(await import("effect-atproto/" + name), sdk[name]);
}
// Inferred aliases force TypeScript to name even the uncalled generic functions.
const aliases = modules.flatMap(name => Object.keys(sdk[name]).map(member =>
  `export const ${name}_${member} = ${name}.${member};`
));
// Infer a return type for each public non-generic alias and interface too.
// These can point at a private declaration even when annotations work.
const ts = createRequire(process.argv[2] + "/package.json")("typescript-ast");
for (const [prefix, names] of [["", modules], ["bsky/", Object.keys(bsky)]]) {
  for (const name of names) {
    const file = `node_modules/effect-atproto/dist/${prefix}${name}.d.ts`;
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
    for (const decl of source.statements) {
      if (!(ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl))) continue;
      if (decl.typeParameters?.length || !decl.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      aliases.push(`export const infer_${name}_${decl.name.text} = (x: ${name}.${decl.name.text}) => x;`);
    }
  }
}
writeFileSync("aliases.mts", [
  `import { ${modules.join(", ")} } from "effect-atproto";`,
  `import { ${Object.keys(bsky).join(", ")} } from "effect-atproto/bsky";`,
  ...aliases,
].join("\n"));
await assert.rejects(import("effect-atproto/internal/bytes"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
await assert.rejects(import("effect-atproto/bsky/internal/text"), { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" });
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
  if (doc === "GUIDE") {
    const [, script] = markdown.match(/^## Generate a collection\r?\n[\s\S]*?^```js\r?\n([\s\S]*?)^```\r?$/m);
    writeFileSync("generate.mjs", script);
  }
  let count = 0;
  for (const [, code] of markdown.matchAll(/^```ts\r?\n([\s\S]*?)^```\r?$/gm)) {
    const name = /^export const (\w+)\b/m.exec(code)?.[1] ?? String(count);
    writeFileSync(`example-${doc}-${name}.mts`, code, { flag: "wx" });
    count++;
  }
  if (!count) throw new Error(`No TypeScript examples in ${doc}.md`);
}
EOF

# Only the build project installs a platform adapter. The runtime stays SDK + Effect.
statusphere="$package_dir/../../examples/statusphere"
install_consumer generator "effect@$effect" "@effect/platform-node@$effect"
cp ../client/generate.mjs .
cp -R "$statusphere/lexicons" .
fixtures="$package_dir/../core/test/fixtures/lexicons"
cp -R "$fixtures/thread" .
node --input-type=module <<'EOF'
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { generate, readDirectory, readSource } from "effect-atproto/lexicon-generator";

globalThis.fetch = () => { throw new Error("Unexpected network access during generation"); };
await import("./generate.mjs");
for (const options of [{ fragments: "false" }, { representation: "Native" }, { fragment: true }]) {
  const failure = await Effect.runPromise(Effect.flip(generate([], options)));
  assert.equal(failure.location, "options");
}
await Effect.runPromise(Effect.gen(function* () {
  const missing = yield* Effect.flip(readSource("missing.json"));
  assert.equal(missing.reason._tag, "NotFound");
  const sources = yield* readDirectory("thread");
  assert.deepEqual(sources.map(source => source.name), [
    join("thread", "api", "getThread.json"), join("thread", "models", "defs.json"),
  ]);
  writeFileSync("Thread.ts", yield* generate(sources));
}).pipe(Effect.provide(NodeServices.layer)));
EOF
cp Statusphere.ts ../client/
cd "$consumer_dir/client"
"$tsc" --declaration --strict --module NodeNext --target es2022 --lib esnext,dom,dom.iterable example-GUIDE-statuses.mts
"$package_dir/../../node_modules/.bin/oxfmt" --config "$package_dir/../../.oxfmtrc.jsonc" \
  --stdin-filepath=Lexicons.ts < Statusphere.ts | cmp "$statusphere/Lexicons.ts" -

# Compile the generated definitions using only public SDK imports.
mkdir generated
cp ../generator/Thread.ts generated/
cp "$fixtures/examples.json" "$fixtures/checked.json" "$fixtures/checkedNote.json" "$fixtures/fragments.json" .
cp example-GUIDE-pattern.mts generated/checks.mts
cat > generated/visits.ts <<'EOF'
import { Schema } from "effect";
export let visits = 0;
export const count = (_enabled: true) => Schema.makeFilter(() => { visits++; });
EOF
node --input-type=module - "${1:-}" <<'EOF'
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build, extensions } from "./example-GUIDE-extensions.mts";
import { Effect, Schema } from "effect";
import { check, Document, generate } from "effect-atproto/lexicon-generator";
import examples from "./examples.json" with { type: "json" };
const checked = ["checked.json", "checkedNote.json"].map(name => ({ name, contents: readFileSync(name, "utf8") }));
writeFileSync("generated/Checked.ts", await Effect.runPromise(build(checked)));
const definitions = { name: "fragments.json", contents: readFileSync("fragments.json", "utf8") };
writeFileSync("generated/Fragments.ts", await Effect.runPromise(generate([definitions], { fragments: true, extensions })));
const decode = Schema.decodeUnknownEffect(Document);
const native = await Effect.runPromise(Effect.forEach(examples.Operations, doc => decode(doc)).pipe(
  Effect.flatMap(docs => generate([...docs, ...checked, definitions], { fragments: true, representation: "native", extensions })),
));
writeFileSync("generated/Native.ts", native);
const count = check({ on: "string", from: "./visits.js", name: "count", argument: Schema.Literal(true) });
for (const representation of ["json", "native"]) {
  const child = { type: "union", refs: ["#left", "#right"], closed: representation === "json" };
  const branch = { type: "object", properties: { value: { type: "string", "x-count": true }, child } };
  const tree = { lexicon: 1, id: "com.example.tree", defs: {
    main: { type: "query", output: { encoding: "application/json", schema: child } },
    left: branch, right: branch,
  } };
  writeFileSync(`generated/tree-${representation}.ts`, await Effect.runPromise(
    generate([tree], { representation, extensions: { "x-count": count } }),
  ));
}
const binary = {
  lexicon: 1, id: "com.example.binary",
  defs: { main: { type: "record", key: "tid", record: {
    type: "object", required: ["value"], properties: { value: { type: "bytes" } },
  } } },
};
writeFileSync("generated/Binary.ts", await Effect.runPromise(generate([binary], { representation: "native" })));
const compare = process.argv[2] === "--discovery";
if (compare) mkdirSync("inputs");
for (const [name, documents] of Object.entries(examples)) {
  if (compare) {
    for (const doc of documents) writeFileSync(`inputs/${doc.id}.json`, JSON.stringify(doc));
  }
  const output = Effect.forEach(documents, doc => decode(doc)).pipe(Effect.flatMap(generate));
  writeFileSync(`generated/${name}.ts`, await Effect.runPromise(output));
}
EOF
cp "$package_dir/test/check.mts" generated/
"$tsc" --declaration --strict --noUnusedLocals --module NodeNext --target es2022 --lib esnext,dom,dom.iterable generated/*.ts generated/check.mts
node generated/check.mjs

# Compile a second consumer with only the emitted declarations in scope.
mkdir declarations
cp generated/*.d.ts generated/checks.d.mts declarations/
cat > declarations/consumer.mts <<'EOF'
import { collections } from "./Binary.js";
import { endpoints, fragments } from "./Native.js";

const item = fragments["com.example.defs#item-1"];
export const goodItem: typeof item.Type = { mode: "post", child: { mode: "reply", signature: new Uint8Array() } };
export const wireItem: typeof item.Encoded = { mode: "reply", signature: { $bytes: "AQ==" } };
// @ts-expect-error The string fragment retains its literal union in recursive fields.
export const wrongMode: typeof item.Type = { mode: "post", child: { mode: "unknown" } };
// @ts-expect-error The main object uses the bare NSID.
export const wrongKey = fragments["com.example.object#main"];
// @ts-expect-error Collections have their own map.
export const wrongRecord = fragments["com.example.checkedNote"];
// @ts-expect-error The wire side requires JSON byte wrappers.
export const wrongItem: typeof item.Encoded = { mode: "reply", signature: new Uint8Array() };

const binary = collections["com.example.binary"].record;
const query = endpoints["com.example.query"].output.schema;
const data = { $type: "com.example.binary", value: new Uint8Array([1]) } as const;
const extra = [{ bytes: new Uint8Array([2]) }];

export const good: typeof binary.Type = { ...data, extra };
export const wire: typeof binary.Encoded = { ...data, value: { $bytes: "AQ==" } };
export const goodQuery: typeof query.Type = { label: null, extra };
// @ts-expect-error A recursive extension cannot contain a function.
export const bad: typeof binary.Type = { ...data, extra: [() => true] };
// @ts-expect-error An emitted endpoint must retain the recursive constraint too.
export const badQuery: typeof query.Type = { label: null, extra: [[() => true]] };
// @ts-expect-error JSON bytes must retain the wrapper on the encoded side.
export const badWire: typeof binary.Encoded = data;
EOF
"$tsc" --noEmit --strict --exactOptionalPropertyTypes --module NodeNext --target es2022 --lib esnext,dom,dom.iterable declarations/consumer.mts

if [[ ${1:-} == --discovery ]]; then
  # Give the official builder its own module resolution, outside the packed client.
  reference="$package_dir/../../test/reference-pds"
  mkdir ../reference
  ln -s "$reference/node_modules" ../reference/node_modules
  cp "$reference/schema-probe.mjs" ../reference/
  cp "$statusphere/lexicons/status.json" inputs/
  cp -R "$fixtures/thread" inputs/
  "$reference/node_modules/.bin/lex" build --lexicons inputs --out ../reference/official --import-ext .ts
  node ../reference/schema-probe.mjs
  echo "Compared generated Lexicons with the official schemas, including query defaults and the two documented differences."

  cat > discovery.mjs <<'EOF'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

const roundTrip = Effect.gen(function* () {
  const { statuses, decodeStatus } = yield* Effect.promise(() => import("./example-GUIDE-statuses.mjs"));
  const accessJwt = readFileSync(0, "utf8");
  const collection = "dev.lloydrichards.statusphere.status";
  const record = yield* decodeStatus({ $type: collection, status: "👩🏽‍💻", createdAt: new Date().toISOString() });
  const client = yield* XrpcClient.Client;
  const receipt = yield* client.procedure(statuses.createRecord, {
    origin, input: { repo: did, collection, record },
  }).pipe(Effect.provideService(FetchHttpClient.RequestInit, {
    headers: { authorization: `Bearer ${accessJwt}` },
  }));
  const rkey = receipt.uri.split("/").at(-1);
  assert.equal(receipt.uri, `at://${did}/${collection}/${rkey}`);
  const params = { repo: did, collection };
  const single = yield* client.query(statuses.getRecord, { origin, params: { ...params, rkey } });
  const history = yield* client.query(statuses.listRecords, { origin, params });
  assert.equal(history.records.length, 1);
  for (const row of [single, history.records[0]]) {
    assert.equal(row.uri, receipt.uri);
    assert.equal(row.cid, receipt.cid);
    assert.deepEqual(row.value, record);
  }
});
const layer = XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer));
await Effect.runPromise(discovery.pipe(Effect.provide(layer)));

const send = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  assert.equal(url.origin, origin);
  return send(input, init);
};
await Effect.runPromise(roundTrip.pipe(Effect.provide(layer)));
EOF
  bun run --cwd "$package_dir/../../test/reference-pds" probe:sync "$PWD"
  exit 0
fi

cat > consumer.mts <<'EOF'
import { Context, Effect, Layer, Schema, SchemaGetter } from "effect";
import { FetchHttpClient } from "effect/http";
import { Lexicon, LexCbor, Repo, SignedRepo, Sync, Xrpc, XrpcClient } from "effect-atproto";
import { Profile } from "effect-atproto/bsky";
import { Text } from "effect-atproto/bsky/Post";

const view = await Effect.runPromise(
  Profile.get({ actor: "alice.test", origin: "https://example.test" }).pipe(
    Effect.provide(XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Effect.provideService(FetchHttpClient.Fetch, async () =>
      Response.json({ did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", handle: "alice.test" })),
  ),
);
if (Schema.decodeSync(Text)(view.handle) !== "alice.test") throw new Error("Unexpected profile");

const link = LexCbor.from(LexCbor.CidLink);
const hex = "d82a5825000171122071d8c9321428a923e42e25900bf53ea4ddf1060dfdfb4b86ca444063aeacda67";
const wire = Schema.decodeSync(Schema.Uint8ArrayFromHex)(hex);
const cid: LexCbor.CidLink = Schema.decodeSync(link)(wire);
if (cid.toString() !== "bafyreidr3detefbiver6ilrfsaf7kpve3xyqmdp57nfynsseibr25lg2m4" ||
    Schema.encodeSync(Schema.Uint8ArrayFromHex)(Schema.encodeSync(link)(cid)) !== hex) {
  throw new Error("Unexpected CBOR link in the standalone client");
}

const profile = Lexicon.collection("app.bsky.actor.profile", {
  key: Schema.Literal("self"),
  fields: { displayName: Schema.optionalKey(Schema.String) },
});
const { getRecord } = Repo.endpoints(profile);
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

if (error._tag !== "SignedBackendUnavailable" || !error.message.includes("@atproto/repo")) {
  throw new Error("Expected an actionable missing repository backend error");
}

// A consumer's response codec can require a service at the call site.
class Prefix extends Context.Service<Prefix, string>()("example/Prefix") {}
const handle = Schema.String.pipe(Schema.decode({
  decode: SchemaGetter.transformEffect(value => Effect.map(Prefix, prefix => prefix + value)),
  encode: SchemaGetter.passthrough(),
}));
const read = Xrpc.query("com.example.account.handle", { output: Xrpc.json(handle) });
const result = await Effect.runPromise(
  Effect.gen(function* () {
    const client = yield* XrpcClient.Client;
    return yield* client.query(read, { origin: "https://example.test" });
  }).pipe(
    Effect.provide(XrpcClient.Client.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Effect.provideService(FetchHttpClient.Fetch, async () => Response.json("alice.test")),
    Effect.provideService(Prefix, "@"),
  ),
);
if (result !== "@alice.test") throw new Error("Response codec did not receive its service");
EOF

"$tsc" --noEmit --strict --module NodeNext --lib esnext,dom,dom.iterable consumer.mts example-*.mts
node consumer.mts

# Install independently so Bun cannot resolve a peer from the npm consumer.
(
  mkdir ../bun-client
  cp package.json consumer.mts ../bun-client/
  cd ../bun-client
  bun add --ignore-scripts "../$archive" "effect@$effect"
  bun consumer.mts
)

# A library must be able to publish inferred SDK types without private imports.
cat > methods.mts <<'EOF'
import { XrpcClient, type XrpcServer } from "effect-atproto";
export const getQuery = (client: XrpcClient.Client["Service"]) => client.query;
export const getProcedure = (client: XrpcClient.Client["Service"]) => client.procedure;
export const subscribe = XrpcClient.subscribe;
export const getSessionQuery = (client: XrpcClient.SessionClient) => client.query;
export const getSessionProcedure = (client: XrpcClient.SessionClient) => client.procedure;
export const getRequireAccount = <G extends XrpcServer.Group>(group: G) => group.requireAccount;
EOF

# Inferring the result of a generic call can expose private types (TS2883)
# even when re-exporting the method itself works.
cat > wrappers.mts <<'EOF'
import type { Xrpc, XrpcClient } from "effect-atproto";
export function runQuery<D extends Xrpc.Query>(
  query: XrpcClient.Query, endpoint: D, options: Parameters<typeof query<D>>[1],
) {
  return query(endpoint, options);
}
export function runProcedure<D extends Xrpc.Procedure, R>(
  procedure: XrpcClient.Procedure, endpoint: D, options: Parameters<typeof procedure<D, R>>[1],
) {
  return procedure(endpoint, options);
}
export function runSubscription<D extends Xrpc.Subscription>(
  subscribe: XrpcClient.Subscribe, endpoint: D, options: Parameters<typeof subscribe<D>>[1],
) {
  return subscribe(endpoint, options);
}
EOF

cat > library.mts <<'EOF'
import { Effect, Schema } from "effect";
import { type Car, Identity, Lexicon, Repo, type SignedRepo, Sync, type Syntax, Xrpc, XrpcClient, XrpcServer } from "effect-atproto";
export * from "./aliases.mjs";
export * from "./methods.mjs";
export * from "./wrappers.mjs";
import { Post, Profile } from "effect-atproto/bsky";
import * as OAuth from "effect-atproto/oauth";
export const buildClient = () => XrpcClient.Client.make;
export const restore = (id: OAuth.SessionId) => OAuth.Sessions.use((sessions) => sessions.restore(id));
export const publish = (account: OAuth.Account, text: string) =>
  Post.createWithSession(account, { text });
export const view = (origin: string, actor: Syntax.AtIdentifier) => Profile.get({ origin, actor });

export const profile = Lexicon.collection("app.bsky.actor.profile", {
  key: Schema.Literal("self"),
  fields: { displayName: Schema.String },
});
export const profileRecord = profile.record;
export const records = Repo.endpoints(profile);
export const { getRecord, putRecord, listRecords } = records;
export const profiles = XrpcServer.group("profiles", getRecord, putRecord).requireAccount(putRecord);
export const stream = (origin: string) => Repo.streamRecords(listRecords, {
  origin, params: { repo: "alice.example.org", collection: profile.nsid },
});
export const loadKey = (key: SignedRepo.Keypair) => Effect.succeed(key);
export const create = (snapshot: SignedRepo.Snapshot) => snapshot.stageCreate;
export const update = (snapshot: SignedRepo.Snapshot) => snapshot.stageUpdate;
export const field = (record: SignedRepo.RecordInput, key: string) => record[key];
export const values = (record: SignedRepo.RecordInput) => Object.values(record);
export const document = (identity: Identity.ResolvedIdentity) => identity.document;

const account = Xrpc.query("com.example.account.whoAmI", { output: Xrpc.json(Schema.String) });
const api = XrpcServer.group("identity", account).requireAccount(account);
export const routes = XrpcServer.layer(api, builder =>
  builder.handle(account, () => Effect.map(XrpcServer.CurrentAccount, user => user.did)),
);

export const blockCid = (block: Car.Block) => block.cid;
export const lookup = Identity.resolveHandleQuery;
export const writes = Repo.applyWrites;
export const remove = Repo.deleteRecord;
export const events = Sync.subscribeRepos;
export const describe = Repo.describeRepo;
export const status = Sync.getRepoStatus;
export const head = Sync.getLatestCommit;
export const list = Sync.listRepos;
export const download = Sync.getBlob;
export const readBlob = (origin: string, did: Syntax.Did, cid: Syntax.Cid) =>
  XrpcClient.query(Sync.getBlob, { origin, params: { did, cid } });
EOF
cat > downstream.mts <<'EOF'
import { Context, Effect, Layer, Schema, type Scope, Stream } from "effect";
import type * as OAuth from "effect-atproto/oauth";
import type { Post, Profile } from "effect-atproto/bsky";
import { restore, publish, view } from "./published/library.mjs";
import type { HttpRouter } from "effect/http";
import type { Socket } from "effect/socket";
import type { Car, Identity, LexCbor, SignedRepo, Sync, XrpcClient } from "effect-atproto";
import type { Collection, TypedObject } from "effect-atproto/Lexicon";
import type { Endpoint, Endpoints } from "effect-atproto/Repo";
import type { Query, Procedure, Subscribe, SessionQuery, SessionProcedure } from "effect-atproto/XrpcClient";
import type { RequireAccount } from "effect-atproto/XrpcServer";
import { AtUri, Lexicon, Repo, Syntax, Xrpc, XrpcServer } from "effect-atproto";
import { field, values, document } from "./published/library.mjs";
import { create, update, routes, stream, XrpcClient_query, XrpcServer_layer } from "./published/library.mjs";
import { getQuery, getProcedure, subscribe, getSessionQuery, getSessionProcedure } from "./published/library.mjs";
import { runQuery, runProcedure, runSubscription } from "./published/library.mjs";
import { getRequireAccount, profile, profileRecord, records } from "./published/library.mjs";
import { getRecord, putRecord, profiles, blockCid, writes, remove, events, lookup, describe, status, head, list, download, readBlob } from "./published/library.mjs";
import { downloadBlob } from "./example-GUIDE-downloadBlob.mts";

type Fields = { readonly displayName: Schema.String };
profile satisfies Collection<"app.bsky.actor.profile", Schema.Literal<"self">, Fields>;
profileRecord satisfies TypedObject<typeof profile.nsid, Fields>;
records satisfies Endpoints<typeof profile>;
getRecord satisfies Endpoint<typeof profile, "getRecord">;
declare const operation: Endpoint<typeof profile, "getRecord" | "putRecord">;
operation satisfies Endpoints<typeof profile>["getRecord" | "putRecord"];
if (operation._tag === "Query") operation satisfies typeof getRecord;
else operation satisfies typeof putRecord;
type DeletionGroup = XrpcServer.Group<string, readonly [typeof Repo.deleteRecord]>;
const protectDelete = <G extends DeletionGroup>(g: G) => g.requireAccount(Repo.deleteRecord);
protectDelete(XrpcServer.group("writes", Repo.deleteRecord)).protectedEndpoints satisfies ReadonlyArray<typeof Repo.deleteRecord>;
profiles.endpoints[0] satisfies typeof getRecord;
profiles.protectedEndpoints satisfies ReadonlyArray<typeof putRecord>;
const group = XrpcServer.group("mixed", getRecord, putRecord, events);
const protect = getRequireAccount(group);
protect satisfies RequireAccount<typeof group>;
const secured = protect(putRecord).requireAccount(getRecord);
secured satisfies XrpcServer.Group<"mixed", typeof group.endpoints, typeof putRecord | typeof getRecord>;
// @ts-expect-error Subscriptions cannot require an account.
protect(events);
// @ts-expect-error Only descriptors registered with this group can be protected.
protect(remove);

XrpcClient_query satisfies typeof XrpcClient.query;
declare const client: XrpcClient.Client["Service"];
declare const session: XrpcClient.SessionClient;
getQuery(client) satisfies Query;
getProcedure(client) satisfies Procedure;
subscribe satisfies Subscribe;
getSessionQuery(session) satisfies SessionQuery;
getSessionProcedure(session) satisfies SessionProcedure;
const origin = "https://example.test";
declare const account: Effect.Success<ReturnType<typeof restore>>;
account satisfies OAuth.Account;
publish(account, "hello") satisfies Effect.Effect<
  Post.Receipt, XrpcClient.UnaryError<"InvalidSwap"> | XrpcClient.SessionTransportError<OAuth.RestoreError | OAuth.StoreError>
>;
const Reader = Context.Service<{ readonly query: Query }>("test/Reader");
const read = view(origin, "alice.example.org").pipe(Effect.provide(Layer.succeed(Reader, client)));
read satisfies Effect.Effect<Profile.View, XrpcClient.UnaryError<never>, XrpcClient.Client>;
// @ts-expect-error An unrelated reader cannot supply the client's runtime key.
Effect.runPromise(read);
declare const asText: boolean;
// @ts-expect-error Select a complete descriptor or use Schema.Union.
Xrpc.query("com.example.ambiguous", { output: Xrpc.json(asText ? Schema.String : Schema.Int) });

const params = { repo: "alice.example.org", collection: profile.nsid, rkey: "self" } as const;
client.query(getRecord, { origin, params }) satisfies Effect.Effect<
  { readonly value: { readonly displayName: string } }, XrpcClient.UnaryError<"RecordNotFound">
>;
// @ts-expect-error The profile key must be "self".
client.query(getRecord, { origin, params: { ...params, rkey: "other" } });
const custom = Lexicon.collection("com.example.note", {
  key: "any",
  record: Schema.Struct({ $type: Schema.Literal("com.example.note"), text: Schema.String }),
});
client.procedure(Repo.endpoints(custom).createRecord, {
  origin, input: { repo: params.repo, collection: custom.nsid, record: { $type: custom.nsid, text: "Hi" } },
});
// @ts-expect-error The discriminator must match the collection.
Repo.endpoints({ ...profile, record: custom.record });
// @ts-expect-error The creation key must match the collection key.
Repo.endpoints({ ...profile, createKey: custom.createKey });
// @ts-expect-error Custom key schemas must require a key.
Lexicon.collection("com.example.note", { key: Schema.optionalKey(Schema.Literal("self")), fields: {} });
declare const selected: typeof profile | typeof custom;
// @ts-expect-error Narrow to one definition before pairing its NSID with the record.
Repo.endpoints(selected);
const firstOnly = {
  ...records.listRecords,
  params: records.listRecords.params.mapFields(fields => ({
    ...fields, cursor: Schema.optionalKey(Schema.Literal("start")),
  })),
};
// @ts-expect-error A later page can return an arbitrary cursor.
Repo.streamRecords(firstOnly, { origin, params: { repo: params.repo, collection: profile.nsid } });

const request = { params: { handle: "alice.example.org" } } as const;
getSessionQuery(session)(lookup, request) satisfies Effect.Effect<
  { readonly did: string }, XrpcClient.UnaryError<"HandleNotFound"> | XrpcClient.SessionTransportError
>;
// @ts-expect-error A session supplies the origin.
getSessionQuery(session)(lookup, { ...request, origin });
const routing = {
  proxy: { did: "did:web:api.bsky.app", service: "bsky_appview" },
  labelers: [{ did: "did:web:mod.example.com", redact: true }],
} satisfies XrpcClient.SessionRouting;
getSessionQuery(session)(lookup, { ...request, routing });
// @ts-expect-error A proxy takes a service DID, not a URL.
getSessionQuery(session)(lookup, { ...request, routing: { proxy: { did: origin, service: "view" } } });
// @ts-expect-error Labelers are typed selections rather than raw header values.
getSessionQuery(session)(lookup, { ...request, routing: { labelers: ["did:web:mod.example.com"] } });
// @ts-expect-error Anonymous calls have no session routing.
getQuery(client)(lookup, { ...request, origin, routing });
// @ts-expect-error The descriptor requires a handle.
getQuery(client)(lookup, { origin });
// A response decoder can independently require the same service as the accessor.
declare const needsClient: Schema.Codec<string, string, XrpcClient.Client>;
const nested = Xrpc.query("com.example.nested.read", { output: Xrpc.json(needsClient) });
const decoded = getQuery(client)(nested, { origin });
declare const clientKey: XrpcClient.Client;
clientKey satisfies Effect.Services<typeof decoded>;
decoded satisfies Effect.Effect<string, XrpcClient.UnaryError, XrpcClient.Client>;

// Calls through an extracted method must fit every possible endpoint.
const byName = Xrpc.procedure("com.example.profile.save", {
  input: Xrpc.json(Schema.Struct({ name: Schema.String })),
});
const byId = Xrpc.procedure("com.example.profile.save", {
  input: Xrpc.json(Schema.Struct({ id: Schema.String })),
});
declare const save: typeof byName | typeof byId;
getSessionProcedure(session)(save, { input: { name: "Alice", id: "a" } });
getSessionProcedure(session)(save, { input: { name: "Alice", id: "a" }, routing });
// @ts-expect-error The second descriptor also requires an id.
getSessionProcedure(session)(save, { input: { name: "Alice" } });

const upload = Xrpc.procedure("com.example.profile.upload", { input: Xrpc.bytes("image/*") });
declare const body: Stream.Stream<Uint8Array, never, Disk>;
const send = getProcedure(client);
const uploadOptions = { origin, input: { body, contentType: "image/png" } };
const sent = send(upload, uploadOptions);
sent satisfies Effect.Effect<void, XrpcClient.UnaryError, Disk>;
({ _tag: "Disk" } as const) satisfies Effect.Services<typeof sent>;
// @ts-expect-error A wildcard upload needs a concrete media type.
send(upload, { origin, input: { body } });
getSessionProcedure(session)(Repo.uploadBlob, {
  input: { body: new Uint8Array(3), contentType: "image/png" },
}) satisfies Effect.Effect<{ readonly blob: Lexicon.BlobRef }, XrpcClient.UnaryError | XrpcClient.SessionTransportError>;
// @ts-expect-error A session cannot replay a stream, even one with no service requirements.
getSessionProcedure(session)(upload, { input: { body: Stream.empty, contentType: "image/png" } });

runQuery(getQuery(client), lookup, { origin, ...request }) satisfies Effect.Effect<
  { readonly did: string }, XrpcClient.UnaryError<"HandleNotFound">
>;
runProcedure<typeof upload, Disk>(send, upload, uploadOptions) satisfies typeof sent;
runSubscription(subscribe, events, { origin, params: {} }) satisfies Stream.Stream<
  Xrpc.SubscriptionMessage<typeof events>,
  XrpcClient.RequestError | XrpcClient.SubscriptionError,
  Socket.WebSocketConstructor
>;

XrpcServer_layer satisfies typeof XrpcServer.layer;
routes satisfies Layer.Layer<never, never, HttpRouter.HttpRouter | XrpcServer.AccountVerifier>;
create satisfies (s: SignedRepo.Snapshot) => SignedRepo.Snapshot["stageCreate"];
update satisfies (s: SignedRepo.Snapshot) => SignedRepo.Snapshot["stageUpdate"];
const record: SignedRepo.RecordInput = { langs: ["en"] as const };
field(record, "langs") satisfies SignedRepo.RecordValue | undefined;
values(record) satisfies ReadonlyArray<SignedRepo.RecordValue | undefined>;
const nestedValues: ReturnType<typeof field> = [new Uint8Array(2), { langs: ["en"] }, null];
// @ts-expect-error Recursive arrays must retain their element type in published declarations.
const invalid: ReturnType<typeof field> = [[() => 1]];
document satisfies (identity: Identity.ResolvedIdentity) => Identity.DidDocument;
declare const entry: Stream.Success<ReturnType<typeof stream>>;
entry.value.displayName satisfies string;
blockCid satisfies (block: Car.Block) => LexCbor.CidLink;
lookup satisfies typeof Identity.resolveHandleQuery;
writes satisfies typeof Repo.applyWrites;
remove satisfies typeof Repo.deleteRecord;
events satisfies typeof Sync.subscribeRepos;
describe satisfies typeof Repo.describeRepo;
status satisfies typeof Sync.getRepoStatus;
head satisfies typeof Sync.getLatestCommit;
list satisfies typeof Sync.listRepos;
download satisfies typeof Sync.getBlob;
const did = "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa";
const cid = Syntax.Cid.make("bafkreiadsbmmn4waznesyuz3bjgrj33xzqhxrk6mz3ksq7meugrachh3qe");
const address = AtUri.Record.make("at://alice.example.org/app.bsky.actor.profile/self");
address satisfies import("effect-atproto/AtUri").Record;
// @ts-expect-error A record address cannot supply a CID.
readBlob(origin, did, address);
const text = Schema.Struct({ $type: Schema.Literal(profile.nsid), text: Schema.String });
const count = Schema.Struct({ $type: Schema.Literal(profile.nsid), count: Schema.Int });
declare const choice: typeof text | typeof count;
// @ts-expect-error A runtime choice of codecs does not accept both shapes.
Lexicon.collection(profile.nsid, { key: "any", record: choice });
// @ts-expect-error Pick the descriptor before passing a record.
Repo.createRecord(choice);
// @ts-expect-error Pick the descriptor before passing a record.
Repo.putRecord(choice);
// @ts-expect-error Narrow to a single record codec first.
Repo.getRecord(choice);
// @ts-expect-error Narrow to a single record codec first.
Repo.listRecords(choice);
const alternatives = Schema.Union([text, count]);
Repo.createRecord(alternatives);
Repo.endpoints(Lexicon.collection(profile.nsid, { key: "any", record: alternatives }));
declare const flag: boolean;
const single = Schema.Literal("self");
const conditional = Lexicon.collection(profile.nsid, { key: flag ? "any" : single, fields: {} });
// @ts-expect-error A runtime choice of key rules cannot accept all keys.
Repo.endpoints(conditional);
const other = Schema.Literal("other");
// @ts-expect-error Select one key codec before binding a custom record.
Repo.endpoints(Lexicon.collection(profile.nsid, { key: flag ? single : other, record: text }));
Repo.endpoints(Lexicon.collection(profile.nsid, { key: Schema.Union([single, other]), record: text }));
// @ts-expect-error The decoded record is required.
Repo.getRecord(Schema.optionalKey(text));
// @ts-expect-error A missing record cannot be synthesized while decoding.
Repo.createRecord(text.pipe(Schema.withDecodingDefaultKey(Effect.succeed({ $type: profile.nsid, text: "" }))));
type Receipt = NonNullable<typeof writes.output.schema.Type.results>[number];
declare const receipt: Receipt;
if (receipt.$type !== "com.atproto.repo.applyWrites#deleteResult") receipt.uri satisfies AtUri.Record;
declare const snapshot: SignedRepo.Snapshot;
const batch = snapshot.stageWrites({ writes: [{ action: "delete", collection: profile.nsid, rkey: "self" }] });
batch satisfies Effect.Effect<SignedRepo.StagedBatch, SignedRepo.SigningError | SignedRepo.RepositoryError | SignedRepo.RecordAlreadyExists | SignedRepo.RecordNotFound | SignedRepo.DuplicatePath, SignedRepo.Signer>;
// @ts-expect-error Signing is a call-time requirement.
batch satisfies Effect.Effect<SignedRepo.StagedBatch, unknown>;
// @ts-expect-error A batch always has at least one operation.
snapshot.stageWrites({ writes: [] });
readBlob(origin, did, cid) satisfies Effect.Effect<
  Xrpc.ByteBody<XrpcClient.ResponseError>, XrpcClient.UnaryError, XrpcClient.Client | Scope.Scope
>;

interface Disk { readonly _tag: "Disk" }
declare const write: (chunk: Uint8Array) => Effect.Effect<void, "DiskFull", Disk>;
const saved = downloadBlob(origin, did, cid, () => true, write);
"DiskFull" satisfies Effect.Error<typeof saved>;
({ _tag: "Disk" } as const) satisfies Effect.Services<typeof saved>;
EOF
# Structural assignability alone would allow the compiler to inline entire signatures.
expect_references() {
  local file="published/$1.d.mts" name
  shift
  for name in "$@"; do
    if ! grep -Fqw "$name" "$file"; then
      echo "Expected $file to retain $name" >&2
      exit 1
    fi
  done
}

check_downstream() {
  "$@" --strict --module NodeNext --lib esnext,dom,dom.iterable \
    --declaration --emitDeclarationOnly --outDir published library.mts
  expect_references methods XrpcClient.{Query,Procedure,Subscribe,SessionQuery,SessionProcedure} XrpcServer.RequireAccount
  expect_references library Lexicon.TypedObject Lexicon.Collection Repo.Endpoints Repo.Endpoint \
    SignedRepo.Keypair SignedRepo.RecordValue Identity.DidDocument OAuth.Account Post.Receipt
  expect_references aliases "typeof Repo."{getRecord,listRecords,createRecord,putRecord} \
    "typeof Xrpc."{json,bytes,query,procedure,subscription} "typeof XrpcServer.error"
  "$@" --noEmit --allowImportingTsExtensions --strict --module NodeNext --lib esnext,dom,dom.iterable downstream.mts
}
check_downstream "$tsc"
# TypeScript 6 can emit a generic method while dropping type arguments.
check_downstream node "$package_dir/../../node_modules/typescript-ast/bin/tsc"

cat > browser.mjs <<'EOF'
import { Lexicon, Identity, Repo, SignedRepo, XrpcClient } from "effect-atproto";

export { Identity, Lexicon, Repo, SignedRepo, XrpcClient };
EOF

bun build browser.mjs --target=browser --outdir=dist --metafile=browser.json
node --input-type=module <<'EOF'
import assert from "node:assert/strict";
import build from "./browser.json" with { type: "json" };
assert.ok(!Object.keys(build.inputs).some(path => path.endsWith("/LexiconGenerator.js")));
EOF

# A single schema imported from the root must not pull in clients or servers.
echo 'import { Syntax } from "effect-atproto"; export const handle = Syntax.Handle;' > handle.mjs
bun build handle.mjs --target=browser --minify --outfile=dist/handle.js --metafile=handle.json
node --input-type=module <<'EOF'
import assert from "node:assert/strict";
import { handle } from "./dist/handle.js";
import build from "./handle.json" with { type: "json" };

assert.ok(handle.ast);
const inputs = Object.values(build.outputs).flatMap(output => Object.keys(output.inputs));
assert.ok(!Object.keys(build.inputs).some(path => path.includes("effect-atproto/dist/bsky/")));
for (const file of ["XrpcClient", "XrpcServer", "SignedRepo"]) {
  assert.ok(!inputs.some(path => path.endsWith(`effect-atproto/dist/${file}.js`)), file);
}
EOF

install_consumer server "@atproto/repo@$backend"
cat > server.mts <<'EOF'
import { Effect, Option } from "effect";
import { SignedRepo } from "effect-atproto";

const snapshot = await Effect.runPromise(
  Effect.gen(function* () {
    const repository = yield* SignedRepo.Repository;
    return yield* repository.open({did: "did:plc:aaaaaaaaaaaaaaaaaaaaaaaa", bytes: Option.none()});
  }).pipe(Effect.provide(SignedRepo.Repository.layer)),
);
if (!Option.isNone(snapshot.head)) throw new Error("Expected an empty repository");
EOF
"$tsc" --noEmit --strict --module NodeNext --lib esnext,dom,dom.iterable server.mts
node server.mts

# Each platform must compile with only its own optional provider installed.
for platform in browser node; do
  peer="@atproto/oauth-client-$platform"
  version=$(node -p "require('$package_dir/package.json').peerDependencies['$peer']")
  extras=()
  types=()
  if [[ $platform == node ]]; then
    extras=("@types/node@24")
    types=(--types node)
  fi
  install_consumer "oauth-$platform" "effect@$effect" "$peer@$version" "${extras[@]}"
  cp "$package_dir/test/oauth/$platform.mts" .
  "$tsc" --strict --noEmit --module NodeNext --target es2024 --lib esnext,dom,dom.iterable "${types[@]}" "$platform.mts"
done

test ! -d node_modules/@atproto/oauth-client-browser
cd ../oauth-browser
test ! -d node_modules/@atproto/oauth-client-node
cat > run.mjs <<'EOF'
import { ManagedRuntime } from "effect";
import { visit, live, write } from "./browser.mts";
const runtime = ManagedRuntime.make(live(window));
window.addEventListener("pagehide", () => void runtime.dispose(), { once: true });
export const run = login => runtime.runPromise(visit(window, login));
export const send = () => runtime.runPromise(write);
EOF
bun build run.mjs --target=browser --format=esm --outfile=browser.js
cd ../oauth-node
cp "$package_dir/test/oauth/consumer.mjs" .
node --input-type=module - "$package_dir" <<'EOF'
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Effect } from "effect";
import { audience, did, probe, publish } from "./node.mts";
import { sessions, proofs, callback, authorize, respond, refreshes, writes } from "./consumer.mjs";
assert.deepEqual(await Effect.runPromise(probe.pipe(Effect.provide(sessions))), { ok: true });
assert.equal(proofs.length, 2);
assert.notEqual(proofs[0], proofs[1]);
const { chromium } = createRequire(process.argv[2] + "/package.json")("playwright");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/*", respond);
  const visit = login => page.evaluate(async account => {
    const { run } = await import("/browser.js");
    return run(account);
  }, login);

  const send = () => page.evaluate(async () => {
    const { send } = await import("/browser.js");
    return send();
  });
  const login = async () => {
    await page.goto(authorize(await visit(did)));
    await page.reload();
  };

  await page.goto(new URL(callback).origin);
  await login();
  assert.equal(await visit(), "compose");
  await page.reload();
  assert.equal(await visit(), did);
  await page.reload();
  assert.equal(await visit(), "signed-out");

  await login();
  assert.equal(await visit(), "compose");
  await login();

  // Complete a second login for the same DID before the first nonce retry.
  const original = audience + "/xrpc/" + publish.nsid;
  await page.route(original, async route => {
    assert.equal(await visit(), "compose");
    await route.fallback();
  }, { times: 1 });
  assert.equal(await send(), "reauthorize");
  assert.deepEqual(writes, [original]);

  // The replacement can write. Its refresh discovers a different PDS.
  assert.equal(await send(), "reauthorize");
  assert.equal(refreshes, 1);
  assert.deepEqual(writes, [original, original]);
  assert.equal(await send(), "signed-out");
} finally {
  await browser.close();
}
EOF
