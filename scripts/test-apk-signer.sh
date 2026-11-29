#!/usr/bin/env bash
set -euo pipefail
# Unprivileged CI-only test: never use or publish the production signing key.
apk="$1"
tools="$ANDROID_HOME/build-tools/37.0.0"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
keytool -genkeypair -alias qa -keyalg RSA -keysize 2048 -validity 2 -dname 'CN=TrackForge ephemeral CI test' -keystore "$temp/qa.p12" -storetype PKCS12 -storepass android -keypass android >/dev/null
expected=$(keytool -exportcert -keystore "$temp/qa.p12" -storepass android -alias qa | sha256sum | cut -d' ' -f1)
"$tools/apksigner" sign --ks "$temp/qa.p12" --ks-pass pass:android --key-pass pass:android --ks-key-alias qa --out "$temp/signed.apk" "$apk"
java --class-path "$tools/lib/apksigner.jar" scripts/VerifyApkSigner.java "$temp/signed.apk" > "$temp/cert.txt"
test "$(cat "$temp/cert.txt")" = "$expected"
if java --class-path "$tools/lib/apksigner.jar" scripts/VerifyApkSigner.java "$apk" > "$temp/unsigned.txt" 2> "$temp/unsigned-error.txt"; then
    echo 'Verifier accepted unsigned APK' >&2
    exit 1
fi
grep -q 'APK signature verification failed' "$temp/unsigned-error.txt"
"$tools/aapt" dump badging "$temp/signed.apk" > "$temp/badging.txt"
if node scripts/android-build-policy.mjs verify "$temp/badging.txt" "$temp/cert.txt" "$TRACKFORGE_VERSION_CODE" "$TRACKFORGE_VERSION_NAME" > "$temp/policy.txt" 2>&1; then
    echo 'Production policy accepted ephemeral signing identity' >&2
    exit 1
fi
grep -q 'APK signing certificate changed' "$temp/policy.txt"
echo 'Verified real SDK signing, unsigned APK rejection and production pin rejection.'
