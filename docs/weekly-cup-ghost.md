# Weekly World Cup leader ghost
The Weekly Cup requires an active cloud account and connectivity at entry. The server returns the current leader's exact three replays (or null when the top result predates replay support). The client pins that response in the saved checkpoint. It does not import a public replay into the personal ghost bank. Regular races and local Cups are unchanged.

Publication carries the actual completed round recordings, in lineup order, and validates car, lap count, track IDs, revision metadata, bounded frame count and exact rounded milliseconds. The best result and its replays occupy the same Cosmos item, so replacement is atomic. Existing API clients can still publish without replays for compatibility; a pre-upgrade result can be matched exactly to attach its replay. No score-verification/anti-cheat claim is made. Deploy API before releasing the new app. Local checkpoints without a pinned opponent require starting a new weekly event; completed legacy results remain available. Large replay payloads are bounded; errors remain visible and publication remains pending.

New round replays optionally carry their recorded car appearance; see [Vehicle artwork](vehicle-artwork.md#recorded-ghost-appearance). Old rounds retain the legacy ghost presentation.

## Verified Weekly Cup rivals

At the start of a verified attempt, choose the nearest strictly faster racer, your verified personal best, an accepted friend, or the world leader. The nearest faster racer is the default. A friend is selected by the opaque accepted relationship ID. The API confirms the requested mode and serves a replay for the exact Cup revision and round. A missing or changed replay is shown as a solo round with normal verified timing.

The app pins the choice and the server's projection for each attempt during the running app session. On a fresh app launch, the continue screen identifies the nearest faster racer as the default for a resumed attempt. The next round or a round restart retains the active pin. Race again starts a new attempt and offers a new choice. The app does not save a competitor ID or public replay to device storage. Ship the API first so the client can verify its choice; without a mode echo it races solo.
