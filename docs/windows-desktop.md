# Windows desktop — portable executable

## Contract

- **One executable:** `TrackForge.exe`, built on `windows-latest` with Tauri 2, no installer or ZIP for the user.
- **One game build:** reuse the Vite `dist/` from `web-assets`, with release gated by `web-build`. The Rust/Tauri build embeds those assets inside the EXE; it does **not** launch a local HTTP server or need a browser tab.
- **Offline first:** racing, editing, local tracks and local records work without an internet connection. Online-only services are not made offline by the desktop wrapper.
- **Data survives upgrades:** the stable `io.trackforge.desktop` app identity keeps the WebView2 profile/localStorage separate from Chrome and Android. Replacing/moving the EXE must not clear local saves. Do not change the identifier without an explicit data migration.
- **LAN Nearby Race:** Windows uses the native Tauri TCP/UDP LAN transport on the local Wi-Fi network. Android users select **LOCAL WI-FI** in Nearby Race; Android Nearby remains available as a separate fallback mode. The multiplayer state machine and binary packet protocol are unchanged. See [LAN multiplayer](lan-multiplayer.md).
- **Updates:** The Windows Options → Updates tab checks the same verified GitHub releases and shows the aggregated changelog. A trusted native command opens the exact release EXE in the default browser; no auto-replacement, sidecar, updater service or extra permissions are added. Windows locks the running EXE, so the player closes the game and replaces the portable file manually. Failed checks and browser-launch errors must be shown.
- **Windows runtime:** requires the Microsoft Edge WebView2 Runtime and a supported x64 Windows 10/11 system. The EXE is not code-signed yet; Windows SmartScreen may warn. Do not circumvent security checks.

## Keyboard and controller checks

Use the same browser Gamepad API in the EXE and web build. The game polls a standard controller only while the window is focused and visible. Bindings stay local to the WebView2 or browser profile. No native gamepad permissions or drivers are bundled.

1. With a controller connected, focus the game and press a button. Check D-pad focus, left-stick pointing, right-stick scrolling, confirm and back in Options. Check Tab, Enter and Esc with the controller disconnected.
2. Under Controls, change a keyboard key and a gamepad button. Save, restart the EXE and check both bindings in a race with manual pedals. Check that Back discards an edit and Reset affects only the selected device.
3. Test steering, throttle, brake, recover and pause. Switch away from the window or unplug the pad mid-turn. Check that input clears and that reconnecting lets you continue without repeated menu clicks.

## Local build (Windows)

Install Node 22+, Rust stable (MSVC target and Visual Studio C++ build tools) and WebView2. From repository root:

```powershell
npm ci
npm run build
cargo build --manifest-path src-tauri/Cargo.toml --release
./src-tauri/target/release/trackforge.exe
```

The executable contains the web assets from the current `dist/` at the moment Rust compiles. The Rust build script watches `../dist` and re-embeds the game after rebuilding Vite assets.

## CD and verification

`.github/workflows/build.yml` keeps the existing Android compilation, signed APK, and release identity. On Windows-relevant PRs and main pushes, the Windows job downloads the verified web artifact and compiles and runs the native Rust test binary using the default test profile. An explicitly dispatched release runs the native tests in release mode, compiles the portable PE executable, and validates it before publication. Manual main release publication waits for JS verification, Android checks, Windows packaging and both Android signing jobs. The release tag contains `trackforge-debug.apk`, `TrackForge.exe` and `trackforge-play.aab`.

Only explicit release builds compile, validate, stage and upload the standalone PE. PRs and main pushes still compile and run native tests, but do not package the game. A retry fills in missing files on the same commit without overwriting existing downloads. No signing credentials are exposed to the Windows job.

### Build performance

Resolve the Rust dependency graph before restoring the cache, and run both test and build with `--locked` against that same resolution. Debug verification and manual release builds have distinct cache keys. This prevents an exact hit on an immutable debug-only or outdated dependency cache from causing repeated release compilation. Cargo timing reports are retained for seven days as `windows-cargo-timings-*` artifacts. Compare cold and warm Windows jobs independently, including cache transfer, native tests, release compilation and artifact upload; retain the existing release checks and embedded assets. The lockfile is currently resolved per job rather than committed, so reproducibility across dependency updates remains a separate follow-up.

### Manual acceptance before considering desktop release production-ready

1. On a clean Windows 10/11 x64 machine with WebView2, launch the downloaded `TrackForge.exe` directly (not an installer).
2. Disconnect the internet; start a race, finish it, use the editor, save a track, and restart the application.
3. Verify saved tracks, identity, ghosts, settings and race results survive restarts and replacement with a newer EXE.
4. Use keyboard steering, braking and menus; verify audio, window resize, game startup and exit.
5. Confirm that Windows can host and join LAN rooms with an Android phone on the same Wi-Fi (including recovery, cup, track transfer and rematch); the Android-only Nearby mode remains independently usable.
6. Check Windows Options → Updates (latest, newer, offline, missing asset); click Download New EXE and verify browser opens the correct GitHub release, not an Android APK. Close and replace the EXE and confirm tracks survive.
7. Inspect Windows security warnings and runtime behavior on a clean non-developer PC.

Rollback is the small Rust desktop wrapper and Windows job/release-asset changes. Removing the desktop release path must not touch Android signing or delete existing desktop user profiles.


## Google account (Windows)

The portable app uses the same account welcome/Profile UI and device-session client as Android. Google opens in the default system browser; the native app uses an ephemeral IPv4 loopback port, random state and S256 PKCE, and exchanges the code over HTTPS. Only the existing Track Forge device session is retained in Windows Credential Manager (not localStorage); Google access/refresh tokens are not persisted. Automatic restoration never opens a browser. The desktop ID token is accepted only at the device-session exchange endpoint; the same verified Google subject identifies the existing player across devices. Desktop requires device sessions enabled. No change to the Tauri identifier, WebView origin, track format, or offline saves.

### Activation (operator configuration)
1. In the **same** Google Cloud project and consent configuration as Android, create an OAuth client of type Desktop app. Use the exact installed-app client ID, not the Android or web client. For the native token exchange, if Google issues/requires a client secret for this public installed client, use its installed-app value (it cannot be confidential in a distributed binary). Never reuse a server/web client secret.
2. Set repository Actions variable `TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID` to the new client ID; if required set `TRACKFORGE_GOOGLE_DESKTOP_CLIENT_SECRET` to the installed-app value. For local Cargo builds use the corresponding environment variables. Without an ID, the EXE remains playable offline and interactive login explicitly reports that desktop OAuth is unconfigured.
3. On the API set `TRACKFORGE_GOOGLE_DESKTOP_CLIENT_ID` to the **same** ID and retain the existing `TRACKFORGE_GOOGLE_CLIENT_ID`. Ensure `TRACKFORGE_ENABLED` and `TRACKFORGE_SESSIONS_ENABLED` are enabled. Add `http://tauri.localhost` to Azure Function App platform CORS and set `TRACKFORGE_ALLOWED_ORIGINS=https://trackforge.local,http://tauri.localhost`. No wildcard. Retain the existing HTTP Tauri origin to preserve local data; do not change the scheme.
4. Deploy the API with the new exchange-audience support before distributing the configured EXE. Build a new release after setting the Actions variables.

### Acceptance
- Connect using the same Google account on Android and Windows; verify identical cloud user ID, progression, garage, and marketplace access. Local data remains separate until existing explicit sync rules apply.
- Close and reopen the EXE; verify silent restore, renewal, sign-out and a different account. Verify offline launch, revoked session and explicit reconnect.
- Cancel or deny browser consent, close the tab, and retry after the bounded timeout. Wrong state / malformed callbacks must not sign in. Never log callback URLs, authorization codes, PKCE verifiers or tokens.
- Verify the configured Windows origin's authenticated API calls and preflight, and unchanged Android login. No Google or production credentials are required for component/native unit tests; live Windows OAuth and real Credential Manager remain a manual acceptance gate.

## Steam desktop channel (private staging; not a live payment release)

The Steam depot is an x64 `Wheeligans.exe` compiled with the `steam-distribution` Cargo feature, plus the matching `steam_api64.dll` from the Steamworks SDK. Steam installs and updates these files itself. Do not package an NSIS/MSI installer, ship `steam_appid.txt`, use Spacewar as the game's App ID, or distribute publisher credentials. The separate portable EXE remains unchanged for existing players until Steam launch and migration are verified.

The Frontend workflow uses the same verified Vite release artifact and run/attempt for the Steam depot. Native contracts compile/test on Windows-relevant PRs; a manual verified main release stages a private `wheeligans-steam-win64-<run>-<attempt>` Actions artifact. It does not upload to Steam or add an asset to the existing GitHub release. Unzip it into the SteamPipe Windows depot content directory, configure the Steam launch executable as `Wheeligans.exe`, and upload via the Steamworks ContentBuilder using your actual App ID/depot ID to a private beta branch first. Install/update through Steam, not GitHub. See [SteamPipe](https://partner.steamgames.com/doc/sdk/uploading).

Native channel detection occurs before update and API clients are constructed. The Steam build cannot call the portable EXE update command, and reports `steam/<run>.<attempt>`, rather than `github/<run>.<attempt>`. The API recognizes an independent `TRACKFORGE_MIN_STEAM_BUILD` setting. **Leave this setting unset for this staging slice.** Steam online access is deliberately unreleased until the compatible Cup publication gate, dedicated mandatory-update UI, actual Steam distribution and payment integration have been verified. Do not configure a false minimum to permit beta testing against production.

The Steamworks SDK is initialized before the WebView is created, uses one native callback pump, and exposes a readiness check, scoped Web API authentication ticket and order authorization result to the game. They are not proof of settlement. The server-only Steam API adapter implements ticket verification, currency lookup, client-session transaction initialization, query and authorized finalization against the explicit sandbox or live namespace. The current shop intentionally does not call these operations until durable order admission and delivery, refund reconciliation and region pricing are integrated and tested. See [Steam payments](steam-payments.md). Overlay behavior is a required physical Steam/WebView2 acceptance check: if unavailable, the native payment readiness check fails closed without falling back to Stripe. A Steam build uses the existing desktop profile identifier and device-session credentials; no save migration or player data rewrite is performed.

Before publishing: validate launch, Steam overlay, native ticket callback, controller, WebView2 installation, Steam update, offline game, existing desktop profile persistence, device login and independent server compatibility. Use a real developer-comp/private beta with the game's App ID and a Steam MicroTxn sandbox. Keep the old portable EXE available until the Steam build is verified. SteamPipe handles upgrades; it is not an installer for direct download.
