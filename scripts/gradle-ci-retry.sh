#!/usr/bin/env bash
# Run from android/. Retry only recognized dependency transport failures.
set -euo pipefail

max_attempts=4
delay=15
log=$(mktemp)
trap 'rm -f "$log"' EXIT

for ((attempt=1; attempt<=max_attempts; attempt++)); do
  if ./gradlew "$@" 2>&1 | tee "$log"; then
    exit 0
  else
    statuses=("${PIPESTATUS[@]}")
  fi
  status=${statuses[0]}
  if (( statuses[1] != 0 )); then
    exit "${statuses[1]}"
  fi
  if (( attempt == max_attempts )) ||
    ! grep -Eqi 'Could not (resolve|download|get resource|GET|HEAD)|Could not transfer artifact' "$log" ||
    ! grep -Eqi 'status code (429|502|503|504)([^0-9]|$)|Read timed out|Connect timed out|Connection reset|Connection refused|Temporary failure in name resolution' "$log"; then
    exit "$status"
  fi
  # Do not retry a build that also reports a compilation or test failure.
  if grep -Eqi 'Compilation failed|Compilation error|There were failing tests|tests? failed|:compile[^ ]* FAILED|:test[^ ]* FAILED' "$log"; then
    exit "$status"
  fi
  echo "::warning::Transient Gradle dependency failure (attempt $attempt/$max_attempts); retrying in ${delay}s."
  sleep "$delay"
  delay=$((delay * 2))
done
