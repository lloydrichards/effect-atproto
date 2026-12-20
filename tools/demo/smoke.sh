#!/usr/bin/env bash
# Exercise the local viewer through HTTP while using private container exec for writes.
set -euo pipefail
compose=(docker compose --env-file .env.demo.local)
origin="http://127.0.0.1:${DEMO_PORT:-18080}"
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
  "${compose[@]}" exec -T "$1" bun presenter.mjs "${@:2}"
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
expect_status 405 /xrpc/com.atproto.sync.subscribeRepos -H 'Connection: Upgrade' -H 'Upgrade: websocket'
for path in /.env /admin /oauth/authorize /presenter.mjs /pds.js /v1/traces /xrpc/com.atproto.sync.getRepo; do
  expect_status 404 "$path"
done
for action in createRecord putRecord deleteRecord applyWrites; do
  expect_status 405 "/xrpc/com.atproto.repo.$action" -X POST
done

alice=$(present pds-a create "Alice • first revision")
bob=$(present pds-b create "Bob • second repository")
for receipt in "$alice" "$bob"; do
  await_record "$(jq -er .uri <<<"$receipt")" "$(jq -er .cid <<<"$receipt")"
done
edited=$(present pds-a edit "$(jq -er .rkey <<<"$alice")" "Alice • revised")
await_record "$(jq -er .uri <<<"$alice")" "$(jq -er .cid <<<"$edited")"
present pds-a delete "$(jq -er .rkey <<<"$alice")" >/dev/null
await_record "$(jq -er .uri <<<"$alice")" ""
await_record "$(jq -er .uri <<<"$bob")" "$(jq -er .cid <<<"$bob")"
present pds-b delete "$(jq -er .rkey <<<"$bob")" >/dev/null
await_record "$(jq -er .uri <<<"$bob")" ""
echo "Both PDSes, verified streams, indexed edits, deletes and public route restrictions passed."
