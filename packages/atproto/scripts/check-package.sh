#!/usr/bin/env bash
set -euo pipefail

package_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
consumer_dir="$(mktemp -d)"
trap 'rm -rf -- "$consumer_dir"' EXIT

cd "$package_dir"
npm pack --pack-destination "$consumer_dir"

cd "$consumer_dir"
npm install --ignore-scripts --no-audit --no-fund --no-save ./effect-atproto-*.tgz
test -s node_modules/effect-atproto/LICENSE

cat > consumer.mts <<'EOF'
import { Schema } from "effect";
import { Sync } from "effect-atproto";

const endpoint: "com.atproto.sync.subscribeRepos" = Sync.subscribeRepos.nsid;
const info = Schema.decodeUnknownSync(Sync.subscribeRepos.message["#info"])({
  name: "OutdatedCursor",
});

if (endpoint !== "com.atproto.sync.subscribeRepos" || info.name !== "OutdatedCursor") {
  throw new Error("Unexpected effect-atproto exports");
}
EOF

"$package_dir/../../node_modules/.bin/tsc" --noEmit --strict --module NodeNext \
  --lib esnext,dom,dom.iterable consumer.mts
node consumer.mts
