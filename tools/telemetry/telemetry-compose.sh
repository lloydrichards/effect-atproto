#!/usr/bin/env bash

exec docker compose --project-directory . -p "${TELEMETRY_PROJECT_NAME:-${PWD##*/}-telemetry}" -f tools/telemetry/compose.telemetry.yaml "$@"
