#!/usr/bin/env bash
# Called only for production main packages. Never import code from PR artifacts.
set -euo pipefail
root=dist/apps/api/src
out="$root/cup-verifiers"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
mkdir "$out"
repo="repos/$GITHUB_REPOSITORY/actions"
# API packages live seven days. The smaller rolling archive survives longer.
# Fetch successive pages only during bootstrap or after many skipped builds.
page=1
while true; do
  runs=$(gh api "$repo/workflows/deploy-api.yml/runs?branch=main&per_page=100&page=$page")
  jq -r --arg repo "$GITHUB_REPOSITORY" --arg run "$GITHUB_RUN_ID" '
    .workflow_runs[] | select(.head_repository.full_name == $repo and .head_branch == "main"
    and (.event == "push" or .event == "workflow_dispatch") and (.id | tostring) != $run)
    | .id' <<< "$runs" >> "$temp/runs"
  # Normally the newest page has a trusted package. Older baseline archives
  # cannot exist outside the API artifact lifetime.
  if jq -e --arg cutoff "$(date -u -d '7 days ago' +%FT%TZ)" '
    (.workflow_runs | length) < 100 or .workflow_runs[-1].created_at < $cutoff' <<< "$runs" > /dev/null; then break; fi
  page=$((page + 1))
done
[[ -s "$temp/runs" ]] || { echo "No trusted Backend history" >&2; exit 1; }
while read -r id; do
  artifacts=$(gh api "$repo/runs/$id/artifacts")
  names=$(jq -r '.artifacts[] | select(.expired == false) | .name' <<< "$artifacts")
  if grep -qx trackforge-cup-verifiers <<< "$names"; then
    gh run download "$id" -n trackforge-cup-verifiers -D "$temp/previous"
    for file in "$temp/previous/"*.mjs; do
      hash=$(sha256sum "$file" | cut -d' ' -f1)
      [[ "$(basename "$file")" == "$hash.mjs" ]] || { echo "Corrupt archived Cup verifier" >&2; exit 1; }
      cp "$file" "$out/$hash.mjs"
    done
    break
  fi
  if grep -qx trackforge-api <<< "$names"; then
    # Bootstrap from every surviving main package. A player may have started
    # several deploys ago, including one whose post-deploy probes failed.
    gh run download "$id" -n trackforge-api -D "$temp/api-$id"
    unzip -p "$temp/api-$id/trackforge-api.zip" "$root/race-verifier.mjs" > "$temp/baseline.mjs"
    test -s "$temp/baseline.mjs"
    hash=$(sha256sum "$temp/baseline.mjs" | cut -d' ' -f1)
    cp "$temp/baseline.mjs" "$out/$hash.mjs"
    rm "$temp/api-$id/trackforge-api.zip"
  fi
done < "$temp/runs"
if ! compgen -G "$out/*.mjs" > /dev/null; then
  echo "No retained Cup verifiers. Restore the preceding main package before deploying." >&2
  exit 1
fi
hash=$(sha256sum "$root/race-verifier.mjs" | cut -d' ' -f1)
cp "$root/race-verifier.mjs" "$out/$hash.mjs"
