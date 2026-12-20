#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
compose=(docker compose --env-file .env.demo.local)
engine=${DEMO_ENGINE:-docker}

if [[ $engine == podman ]]; then
  # Use an ephemeral, user-private API socket. Containers outlive the CLI.
  socket_dir=$(mktemp -d)
  export DOCKER_HOST="unix://$socket_dir/podman.sock"
  podman system service --time=0 "$DOCKER_HOST" &
  api=$!
  function close_demo_api() {
    kill "$api" 2>/dev/null || true
    wait "$api" || true
    rmdir "$socket_dir" 2>/dev/null || true
  }
  trap close_demo_api EXIT
  for attempt in {1..100}; do
    [[ -S "$socket_dir/podman.sock" ]] && break
    sleep 0.05
  done
elif [[ $engine != docker ]]; then
  echo 'DEMO_ENGINE must be docker or podman' >&2
  exit 1
fi

case "${1:-}" in
  up)
    if [[ ! -f .env.demo.local ]]; then bun tools/demo/setup.mjs; fi
    if [[ $engine == podman ]]; then
      # Podman's Docker API does not provide BuildKit.
      podman build --layers -t localhost/effect-atproto-demo:local .
      while read -r image; do
        podman tag localhost/effect-atproto-demo:local "$image"
      done < <("${compose[@]}" config --images)
      build=--no-build
    else
      build=--build
    fi
    "${compose[@]}" up -d "$build" --wait --wait-timeout 120 "${@:2}"
    echo "Open http://127.0.0.1:${DEMO_PORT:-18080}"
    ;;
  smoke) bash tools/demo/smoke.sh ;;
  alice|bob)
    service=pds-a
    if [[ $1 == bob ]]; then service=pds-b; fi
    "${compose[@]}" exec -T "$service" bun presenter.mjs "${@:2}"
    ;;
  *) "${compose[@]}" "$@" ;;
esac
