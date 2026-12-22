#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../apps/api"
npm ci
mkdir -p dist/apps/api/src
node scripts/build-track-validator.mjs

checksum=$(sha256sum dist/apps/api/src/race-verifier.mjs)
printf 'VITE_TRACKFORGE_PHYSICS_VERSION=%s\n' "${checksum%% *}" >> "$GITHUB_ENV"
