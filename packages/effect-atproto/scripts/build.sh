#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
rm -rf -- dist
# Build into the publishable package without touching any workspace's dist.
tsc -p ../core/tsconfig.build.json --outDir dist
tsc -p tsconfig.build.json
tsc -p tsconfig.oauth.json
