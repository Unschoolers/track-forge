# Google Play Android App Bundle

The Play build keeps package `io.trackforge.app`. It uses the Android release
variant with the GitHub installer bridge and the `REQUEST_INSTALL_PACKAGES`
permission removed, and web assets built with `VITE_TRACKFORGE_UPDATE_CHANNEL=play`
so there is no APK updater. Play manages updates; when the published Play version is promoted in the backend policy, older versions display an update-required screen linking to Google Play. GitHub sideload
APK builds and their signing flow are unchanged.

## Choose signing identities once

- Play App Signing uses an **app signing key** for installs Play distributes.
  An existing GitHub APK can only be upgraded in-place by Play if Play's app
  signing certificate matches the APK's existing certificate; a new app signing
  identity otherwise requires testers with a sideloaded install to back up local
  data before a reinstall. Decide before signing enrollment; don't replace
  the original APK key or assume certificates are interchangeable.
- The **upload key** signs the AAB you send to Play; use the key registered
  for TrackForge in Play Console, not WhatFees's key. For the first bundle,
  choose a dedicated upload key. Keep it backed up securely. For native Google
  Sign-In, register the **Play app signing** certificate's SHA-1 with the Android
  OAuth client for `io.trackforge.app`. Don't substitute the upload key's
  fingerprint for the Play signing certificate. Test on a Play-installed build.

## Automatic release build and manual submission

1. In repository Settings → Environments, create **play-signing**, restrict it
   to the exact `main` branch (no tag rules), and leave **Required reviewers**
   unchecked for automatic signing. Save the protection rules. Keep the Play
   upload keystore in
   `TRACKFORGE_PLAY_UPLOAD_KEYSTORE_BASE64`, and its passwords in
   `TRACKFORGE_PLAY_UPLOAD_STORE_PASSWORD` and
   `TRACKFORGE_PLAY_UPLOAD_KEY_PASSWORD` (environment **secrets**). Add the key
   alias in `TRACKFORGE_PLAY_UPLOAD_KEY_ALIAS` and the registered **upload**
   certificate's SHA-256 in `TRACKFORGE_PLAY_UPLOAD_CERT_SHA256` (environment
   **variables**). Never commit keys or post passwords to chat.
   Frontend must pass all three secrets by name to the reusable workflow,
   even when they exist only in the environment. Only the signing job uses them.
2. Every official **Frontend** release on `main` waits for the signed Play bundle.
   Download [trackforge-play.aab](https://github.com/Unschoolers/track-forge/releases/latest/download/trackforge-play.aab)
   directly from **Releases → Assets** next to the Android APK and Windows EXE.
   Each release also links to its own three files above the changelog.
   The AAB uses the verified web build's version name and the APK code plus
   1,000,000 (e.g. APK 1561801 → Play 2561801). Retrying downstream jobs
   preserves this identity. The public release copy remains available after
   the seven-day Actions artifact expires. Play submission and promotion stay manual.

   For a standalone rebuild, run the **Google Play AAB** workflow manually on main. Enter a positive
   `version_code` greater than any TrackForge version code uploaded to Play;
   if an in-place migration from GitHub builds is intended, also exceed the
   version codes testers currently have installed. Enter the visible version
   name (e.g. `2.0.2506`). Rerunning with the same code can rebuild an artifact
   but cannot re-use a code already uploaded to Play.
3. PRs affecting Android, dependencies, Capacitor, build configuration or update packaging also compile and validate an unsigned bundle; ordinary frontend entry-point and Options edits no longer trigger this extra build. PRs never run signing or upload an artifact. The manual build job receives no signing credentials. It validates the bundle and
   the base manifest's package, version and lack of APK-installer permission.
   The protected signing job verifies the upload certificate and signs/verifies
   the AAB separately. A standalone run only creates an Actions artifact.
   Open the run, select **Artifacts → trackforge-play-signed-…**, then extract
   `trackforge-play.aab`. Only the official Frontend workflow publishes it
   to a GitHub Release. Anyone can download the signed release file.
   Neither workflow uploads to Google Play.

For local packaging, use the same SDK, Node and Java versions as CI:

```sh
VITE_TRACKFORGE_UPDATE_CHANNEL=play npm run android:sync
(cd android && TRACKFORGE_VERSION_CODE=1250600 TRACKFORGE_VERSION_NAME=2.0.2506 ./gradlew :app:bundleRelease)
```

Adjust the code before use. Run `bundletool validate --bundle=…` on the file
and verify its base manifest via `bundletool dump manifest --bundle=…`. Use
`jarsigner` (not `apksigner`) to sign it with the authorized Play upload key.
Verify package/version again before uploading to the closed track.

## Mandatory Play version

After the compatible AAB is actually available to every supported Play track/user (not merely uploaded, under review, or in a staged rollout), run **Promote Play version** on main with the published version code, the successful signed Google Play AAB or Frontend release workflow run ID for that exact version, and the availability confirmation checked. Promotion verifies the run was successful on main, belongs to this repository and contains the compatible Cup source baseline; locally signed bundles need a corresponding successful CI signed build to use this promotion path. This advances the Play minimum independently of the GitHub release number. The Android bridge reads the installed package version and channel. The web bundle separately reports its source revision and the build-time verifier digest for diagnostics. Local builds without a release identity cannot use version-enforced online services. Existing clients with no version header are rejected once a channel minimum is active. When a GitHub minimum is active but no Play minimum is configured, Play online access is unavailable until the first actual compatible Play release is promoted. The first promotion accepts the explicit unreleased policy response, then verifies the actual enforced minimum. Before the first Play promotion, distribute a header-aware, server-driven-Cup-compatible build. Account deletion and logout remain available.

## CI dependency transport retries

APK and AAB builds share `scripts/gradle-ci-retry.sh`. It retries recognized transient dependency transport failures up to three times (15, 30 and 60 seconds), preserves Gradle caches and fails immediately on ordinary compilation or test failures. Exhausted retries retain the Gradle exit status.
