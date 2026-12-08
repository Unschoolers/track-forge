# Cloud and track library coordinator boundaries

The public AppController and its command order remain unchanged.

- CloudGameCoordinator owns the shared mutation gate, visible busy/error state and lifecycle facade. AutomaticCloudSync owns account-scoped retries, cancellation, foreground eligibility and the single trailing request. CloudAccountSync owns account/quest/reward/library phases and account-specific diagnostic history. CloudQuestFlow owns claim receipts and pending reward presentation.
- TrackLibraryFlow owns command routing, library navigation/sharing and library snapshots. TrackSelectionFlow owns editor/race/cup/Nearby selection; TrackLibraryMutations owns persistence completion and mutation projections. TrackLibraryTransactions remains the single persistence serialization/import authority.

Preserve account epoch checks, Retry-After, no automatic economy mutation replay, saved-track format, read-only imports, and success only after durable writes. No changes to storage or API formats, UI materials or physics. Revert these commits together to restore the previous coordinator boundaries.

Verification: existing AppController integration suite, new AutomaticCloudSync tests, typecheck, lint, complexity and frontend CI. No tests removed.
