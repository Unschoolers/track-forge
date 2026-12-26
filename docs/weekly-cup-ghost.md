# Weekly World Cup leader ghost
The Weekly Cup requires an active cloud account and connectivity at entry. The server returns the current leader's exact three replays (or null when the top result predates replay support). The client pins that response in the saved checkpoint. It does not import a public replay into the personal ghost bank. Regular races and local Cups are unchanged.

Publication carries the actual completed round recordings, in lineup order, and validates car, lap count, track IDs, revision metadata, bounded frame count and exact rounded milliseconds. The best result and its replays occupy the same Cosmos item, so replacement is atomic. Existing API clients can still publish without replays for compatibility; a pre-upgrade result can be matched exactly to attach its replay. No score-verification/anti-cheat claim is made. Deploy API before releasing the new app. Local checkpoints without a pinned opponent require starting a new weekly event; completed legacy results remain available. Large replay payloads are bounded; errors remain visible and publication remains pending.

New round replays optionally carry their recorded car appearance; see [Vehicle artwork](vehicle-artwork.md#recorded-ghost-appearance). Old rounds retain the legacy ghost presentation.

## Verified Weekly Cup rivals

The world leader is the default for a verified attempt. The compact rival row offers Change to select the nearest strictly faster racer, your verified personal best, or an accepted friend. A friend is selected by the opaque accepted relationship ID. The API confirms the requested mode and serves a replay for the exact Cup revision and round. When an explicitly selected target has no replay before a rival is pinned, the app tries the world leader. If no replay can be loaded, the round can be raced solo with normal verified timing.

The app pins the choice and the server's projection for each attempt during the running app session. On a fresh app launch, the continue screen defaults to the world leader for a resumed attempt. The next round or a round restart retains the active pin, including a world leader fallback. A pinned rival is never replaced by a different rival mid-attempt. Race again starts a new attempt and offers a new choice. The app does not save a competitor ID or public replay to device storage. Ship the API first so the client can verify its choice; without a mode echo it races solo.

## Checkpoint gaps

Hiding the rival car keeps the checkpoint comparison active. A negative green gap means the player is ahead, a positive red gap means behind, and white means tied to the nearest millisecond. The number stays at full opacity for one second of race time and fades over 200 ms. The latest gap remains under the target time.

Complete recorded splits take priority. For any active ghost (personal, creator, friend or Cup) with missing or incomplete splits, the client estimates crossings once at race setup using the same linear movement as ghost playback, the ordered gates, and the recorded finish time. Races without a ghost comparison do not run this reconstruction. Reconstruction is rejected if the replay contains a recovery cut or lacks a complete crossing sequence. A player recovery also clears the comparison. These estimates exist only in memory for the HUD. They never enter scores, saved ghosts, replay proofs, or the server verifier.
