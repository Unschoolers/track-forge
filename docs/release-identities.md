# Native release, game version and physics compatibility

Wheeligans ships one bundled client today. Release identities have separate responsibilities so a future signed game bundle can change without pretending to update the Android binary.

| Identity | Source | Current use |
| --- | --- | --- |
| Native Android release | Installed native package, channel, version code/name and validated GitHub run/attempt for sideload releases | Native installer, Play routing, update checks and the existing `X-TrackForge-Client` contract |
| Game version | Exact checked-out source revision stamped by the Vite CI build | Cloud and race performance diagnostics. The same source can produce different artifact variants |
| Physics version | SHA-256 of the race verifier artifact generated from the same source and locked API build tools | Installed game provenance in diagnostics. The server separately chooses and pins the authoritative verifier for race sessions |

Browser and portable Windows still report their existing embedded GitHub release identity. On Android a missing or failed native release read never falls back to a web-supplied version. Startup bounds each bridge attempt and retries once. A failed read can be retried on subsequent cloud requests, update checks, foreground entry or reconnection. The game remains locally playable and the API retains its existing missing-header compatibility response, including the logout and deletion exceptions.

GitHub APK builds embed the CI run and attempt independently of the player-visible version name. Both numbers must agree with the installed version code. Local builds have no GitHub release identity unless explicitly built with matching release metadata. The Play channel never exposes a GitHub build identity.

The static Play build selection remains necessary to omit the APK installer code from the Play package. Runtime Android update routing uses the native channel. The APK and AAB still bundle the game; there is no remote executable update, feature switch, new API header, or new compatibility gate.

A server-issued race ticket's physics digest identifies the verifier selected for that session, including retained Cup versions. The bundled diagnostic digest records the verifier built alongside the game. A match is useful for diagnosis, but is not attestational proof of client behavior. Keep the existing deterministic input replay, proof hashes, course revisions and server admission unchanged. See [race replays](race-replays.md) and [Cup verification](weekly-cup-anti-cheat.md).

Future web bundle delivery must authenticate the actual bytes (a separate signed manifest and artifact digest), constrain allowed native releases, preserve any persisted data and active attempts, verify exact physics compatibility, and activate only at safe restart boundaries with recovery to a known-good bundle. Source revisions alone do not identify artifact bytes. Do not reuse the native version floor as a game-bundle version floor.

Release and rollback continue using the existing GitHub and Play release workflows and their current server version-promotion policies. See [Google Play builds](google-play-build.md).

For GitHub releases, the verified web artifact owns the shared run/attempt identity. Android packaging derives its native version from the web-assets job outputs, not the current retry attempt. Retrying a failed native job therefore preserves the browser/Windows compatibility floor; a full web rebuild creates a new identity. Artifact names may still use the current job attempt for uniqueness. Browser compatibility verification remains mandatory before promotion.

## Manual recovery at pending gates

Only safe road contacts before the pending timing gate replace the player's saved contact. Keeping the prior contact avoids a long rewind without granting progress for a missed gate. Check eligibility again at reset because lap and gate state can change. The new verifier gets its own build digest. Keep previous verifier artifacts for pinned sessions. No replay fields or saved data change. To roll back, restore the previous verifier for new sessions and retain both versions for outstanding tickets.
