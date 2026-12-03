#!/usr/bin/env bash
# The credentials are only available to the protected signing job, never Gradle.
set -euo pipefail
: "${PLAY_KEYSTORE_BASE64:?Configure the Play upload keystore}"
: "${PLAY_STORE_PASSWORD:?Configure the Play upload store password}"
: "${PLAY_KEY_PASSWORD:?Configure the Play upload key password}"
: "${PLAY_KEY_ALIAS:?Configure the Play upload key alias}"
: "${PLAY_CERT_SHA256:?Configure the expected Play upload certificate SHA-256}"
unsigned=${1:?Provide the unsigned AAB}
signed=${2:?Provide the signed AAB output path}
[[ -s "$unsigned" && ! -e "$signed" ]]
umask 077
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/trackforge-play.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
key_file="$work/upload.keystore"
printf '%s' "$PLAY_KEYSTORE_BASE64" | base64 --decode > "$key_file"
unset PLAY_KEYSTORE_BASE64
keytool -exportcert -keystore "$key_file" -storepass:env PLAY_STORE_PASSWORD -alias "$PLAY_KEY_ALIAS" -file "$work/upload.der"
exported=$(sha256sum "$work/upload.der" | cut -d' ' -f1)
expected=$(printf '%s' "$PLAY_CERT_SHA256" | tr -d ':[:space:]' | tr '[:upper:]' '[:lower:]')
if [[ ! "$expected" =~ ^[0-9a-f]{64}$ || "$exported" != "$expected" ]]; then
  echo 'The provided key does not match the configured Play upload certificate.' >&2
  exit 1
fi
jarsigner -keystore "$key_file" -storepass:env PLAY_STORE_PASSWORD -keypass:env PLAY_KEY_PASSWORD \
  -signedjar "$work/signed.aab" "$unsigned" "$PLAY_KEY_ALIAS"
jarsigner -verify -strict -keystore "$key_file" -storepass:env PLAY_STORE_PASSWORD "$work/signed.aab" "$PLAY_KEY_ALIAS"
cp "$work/signed.aab" "$signed"
