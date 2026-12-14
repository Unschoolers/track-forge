# Cloud and track library coordinator boundaries

The public AppController and its command order remain unchanged.

- CloudGameCoordinator owns the shared mutation gate, visible busy/error state and lifecycle facade. AutomaticCloudSync owns account-scoped retries, cancellation, foreground eligibility and the single trailing request. CloudAccountSync owns account/quest/reward/library phases and account-specific diagnostic history. CloudQuestFlow owns claim receipts and pending reward presentation.
- TrackLibraryFlow owns command routing, library navigation/sharing and library snapshots. TrackSelectionFlow owns editor/race/cup/Nearby selection; TrackLibraryMutations owns persistence completion and mutation projections. TrackLibraryTransactions remains the single persistence serialization/import authority.

Preserve account epoch checks, Retry-After, no automatic economy mutation replay, saved-track format, read-only imports, and success only after durable writes. No changes to storage or API formats, UI materials or physics. Revert these commits together to restore the previous coordinator boundaries.

Verification: existing AppController integration suite, new AutomaticCloudSync tests, typecheck, lint, complexity and frontend CI. No tests removed.

## Home-entry freshness policy

A normal transition back to home is not a reconnect or unconditional synchronization request. A complete successful owner/epoch-scoped pass with unchanged committed track/record/ghost revisions permits skipping the next navigation-triggered pass while the account and last full sync are fresh (five minutes). The same passive freshness decision applies to foreground resumes. Account/quest/reward completion has its own owner/epoch-scoped freshness timestamp; optional personal backups have a separate successful-library checkpoint. Disabled backups no longer force repeated account reconciliation, and inventory-only navigation cannot establish account reconciliation freshness. Pending activities/rewards, errors in eligible phases, unknown revisions, changes, paused work, explicit sync, initial entry, and connectivity restoration preserve their existing paths. Duplicate passive events drain pending work or reuse the already-active pass instead of scheduling a trailing pass. Revisions are process-local and advance only on successful durable writes; a pass concurrent with any local write stays dirty. Restart intentionally re-establishes the baseline. No persisted dirty flag or data migration is needed. The five-minute limit applies to passive home/foreground entry, not to a new background polling timer.

PersonalSync's metadata collector owns cursor traversal, latest-version selection, retirement pin derivation and listing diagnostics. The existing sync pass retains account/consent fences, reconciliation, writes and track-before-record application ordering. Metadata selection retains one authoritative item per key instead of all superseded versions.
