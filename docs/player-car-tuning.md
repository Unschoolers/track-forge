# Player car tuning contract (in development)

The garage owns a separate allocation per car ID. AI cars always use the
existing stock chassis and terrain values plus AI driving policies. A Hard
rival of the same color as the player must not inherit player upgrades.
Different player performance can legitimately influence traffic and catch-up;
it must not change a rival's physical configuration.

The proposed allocation contract is five integer attributes (speed,
acceleration, handling, braking, offroad), 1–10 each, totaling 30.
A point transfer is atomic; malformed or overspent allocations are rejected.
The budget is provisional until calibrated. Default allocations, mapping
curves, persistence and UI are deliberately not enabled by this slice.

The domain race factory accepts already resolved player-only physics and
copies/freezes the chassis and all surface modifiers. The race stepper passes
the snapshot only to the player, even for direct-control non-player slots.
Offline player trials use the same factory. The optional override is absent
from existing stock races and the AI integrator rejects accidental use.

Before wiring allocations to physics, use the AI optimization lab to derive
monotonic, bounded conversion curves and test combined allocations on separate
calibration and held-out tracks. Preserve per-car identity and report
non-finishes and recovery changes. Do not assume each parameter percentage has
equal performance value. Ghost/record categories and multiplayer compatibility
must be explicitly reviewed before enabling customization in scored races.

Tests: allocation conservation/validation, immutable race snapshot,
same-color Hard rival independence, direct-control non-player independence,
and rejection of a player override at the AI physics boundary.
