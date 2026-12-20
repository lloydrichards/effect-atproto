#!/usr/bin/env bash
# Only the read checks use the viewer. Writes stay inside each PDS.
set -euo pipefail
cd "$(dirname "$0")/../.."
presenter=(bun presenter.mjs)
if [[ $# == 0 ]]; then
  compose=(docker compose --env-file .env.demo.local)
  origin="http://127.0.0.1:${DEMO_PORT:-18080}"
elif [[ $# == 2 && $2 =~ ^https://[a-z0-9.-]+(:[0-9]+)?$ ]]; then
  compose=(docker compose -p "$1" -f compose.coolify.yaml)
  presenter=(bun --env-file=/data/service.env presenter.mjs)
  origin=$2
else
  echo "Usage: bash tools/demo/smoke.sh [PROJECT https://HOST]" >&2
  exit 1
fi
timeline=/xrpc/com.example.appview.getTimeline

function expect_status() {
  local expected=$1 path=$2 actual
  shift 2
  actual=$(curl -sS --max-time 6 -o /dev/null -w '%{http_code}' "$@" "$origin$path")
  if [[ "$actual" != "$expected" ]]; then
    echo "Expected $expected for $path, got $actual" >&2
    exit 1
  fi
}

function present() {
  "${compose[@]}" exec -T "$1" "${presenter[@]}" "${@:2}"
}

function await_record() {
  local uri=$1 cid=$2
  for attempt in {1..60}; do
    if curl -fsS --max-time 6 "$origin$timeline?limit=100" |
      jq -e --arg uri "$uri" --arg cid "$cid" '[.posts[] | select(.uri == $uri) | .cid] == (if $cid == "" then [] else [$cid] end)' >/dev/null; then
      return
    fi
    sleep 0.25
  done
  echo "Timeline did not converge for $uri" >&2
  exit 1
}

expect_status 200 /
expect_status 200 /health
expect_status 200 "$timeline"
expect_status 400 "$timeline?token=should-not-forward"
expect_status 405 "$timeline" -X POST
expect_status 405 /xrpc/com.atproto.sync.subscribeRepos --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='
for path in /.env /data/service.env /setup.mjs /admin /oauth/authorize /presenter.mjs /pds.js /v1/traces /xrpc/com.atproto.sync.getRepo; do
  expect_status 404 "$path"
done
for action in createRecord putRecord deleteRecord applyWrites; do
  expect_status 405 "/xrpc/com.atproto.repo.$action" -X POST
done

alice_key=
bob_key=
function cleanup_posts() {
  local status=$?
  if [[ -n $alice_key ]]; then
    present pds-a delete "$alice_key" >/dev/null || echo "Could not remove pds-a post $alice_key" >&2
  fi
  if [[ -n $bob_key ]]; then
    present pds-b delete "$bob_key" >/dev/null || echo "Could not remove pds-b post $bob_key" >&2
  fi
  exit "$status"
}
trap cleanup_posts EXIT

alice=$(present pds-a create "Alice • first revision")
alice_key=$(jq -er .rkey <<<"$alice")
bob=$(present pds-b create "Bob • second repository")
bob_key=$(jq -er .rkey <<<"$bob")
for receipt in "$alice" "$bob"; do
  await_record "$(jq -er .uri <<<"$receipt")" "$(jq -er .cid <<<"$receipt")"
done
edited=$(present pds-a edit "$alice_key" "Alice • revised")
await_record "$(jq -er .uri <<<"$alice")" "$(jq -er .cid <<<"$edited")"
present pds-a delete "$alice_key" >/dev/null
alice_key=
await_record "$(jq -er .uri <<<"$alice")" ""
await_record "$(jq -er .uri <<<"$bob")" "$(jq -er .cid <<<"$bob")"
present pds-b delete "$bob_key" >/dev/null
bob_key=
await_record "$(jq -er .uri <<<"$bob")" ""
echo "Both PDSes, verified streams, indexed edits, deletes and public route restrictions passed."
