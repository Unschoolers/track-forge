# Canonical tracks and bounded friend ghosts — implementation and rollout

## Incident

Opening successive private inbox challenges creates Chapo (2), Chapo (3), and similar duplicate tracks. The current library explicitly keys a shared copy by exact signed bytes plus inbox message/account. This is a storage identity issue, not a display issue. A newer replay or reply is not a new circuit. Current behavior is described in inbox-track-challenges.md and track-library-storage.md; those contracts must be updated when the implementation lands.

## Target contract

- A player's library has one canonical track per proven authored circuit revision. Prefer an existing owned/editable track when the signed authored identity and complete normalized course match. Never merge based on a display name, approximate geometry, or a replay time. Preserve intentional forks, genuinely changed revisions and ambiguous legacy records.
- Separate received ghost records from track geometry. A track exposes a collection of ghost references; each reference resolves to an account-bound record containing the exact signed challenge, target time, car, laps, conditions and message ID. Preserve exact signed source/reply bytes for server validation. Opening a specific inbox message always selects its own ghost, never whichever ghost happens to be fastest.
- Initial proposed cap: ten cached received ghost records per track. One record per authenticated owner/message. Idempotent opens do not increase the count. On overflow evict the oldest inactive received ghost; protect the currently selected/racing ghost. An evicted challenge can be downloaded from the existing inbox while its payload is available (currently 90 days). Expired and evicted challenges are not guaranteed to remain playable. The inbox itself is not pruned by this cap.
- Keep personal bests in their own repository, one best ghost per existing supported configuration; never evict personal records to make room for received ghosts. Creator/publication ghosts and immutable ranked records retain their existing semantics. Respect existing independent personal-ghost storage constraints; any change to them belongs in its own explicit review.
- Normal track selection is no longer forced into the private challenge setup merely because the track has received a ghost. An explicit selected challenge supplies locked conditions and winning reply routing for that race and its rematch. Never leak the private binding through portable exports or another account.
- Do not embed unbounded replay frames or multiple full signed payloads in the track document. Keep replay payloads separately addressable; metadata and reference collections are small and bounded. Respect existing Cosmos compressed document limits and use account-scoped point reads/conditional writes. Do not introduce a feature flag.

## Delivery phases

1. Add a shared, verified course identity policy. Parse and verify the original signed envelope (including reply wrappers); separate authored identity and normalized complete course content from replay, signature randomness, timestamps, and library labels. Validate against the saved track before reusing its ID. Use a deterministic canonical choice (prefer owned original, then oldest compatible library record with stable ID tie-break). Do not use the existing noncryptographic race score identity as a security or exact-geometry boundary.
2. Add a separate account-bound ghost repository with stable keys and capped insertion/eviction. Move challenge context to the explicit race selection/session/reply lifecycle; ordinary races, marketplace and Nearby remain unchanged. Make new challenge opens resolve the canonical track rather than creating copies. Use the existing storage transaction gate, preserve replay validation and account/epoch checks.
3. Add a one-time durable local migration. Build a dry-run plan identifying only proven duplicates and all references before deleting any row. Merge best personal scores using existing category rules; remap ghost keys from old track ID/revision to canonical ID/revision only when layouts match, keeping the fastest valid replay per key. Remap favorites, last-race shortcuts, cup lineup/checkpoint references and any private sync manifests where safe. Preserve original signed challenge records independently. Use a restart-safe journal/backup and a versioned completion marker; commit destination records before deleting duplicates. Because scores/ghosts/preferences currently use separate localStorage banks, do not claim a single IndexedDB transaction covers them; make every migration step idempotent and retryable. Skip destructive cleanup in storage recovery mode. Surface failures and preserve source data.
4. Extend private cloud sync and perform a one-time account-scoped Cosmos cleanup. First restore/merge the latest authoritative private track, score and ghost snapshots, produce a dry-run count and verify destination payloads. Use durable retired-ID aliases/tombstones and conditional writes so legacy history, stale devices and explicit recovery cannot resurrect removed rows. Delete only verified duplicate private-sync documents (including superseded historical rows for retired keys after backup/verification). Do not touch published immutable revisions, ranked records, or inbox payloads. Account deletion and authorization fences remain mandatory. Coordinate client/server deployment and prevent incompatible old clients from recreating retired copies. Checkpoint batches, report conflicts and retain recoverable backups. No production deletion before dry-run review.
5. Verify and release: targeted domain/repository/component tests first, then required CI and two signed-in devices, including a clean-device restore. No UI filtering as a substitute for cleanup. Only after verified production dry-run and successful migration may duplicate rows be reported as removed.

## Regression contracts

- Ten different challenges and repeated replies on one unchanged course create one track; reopening a message preserves the correct target and reply recipient.
- Different signatures/replay times for the same authored layout do not create additional tracks. Changed geometry, direction where revision-affecting, intentional forks, and same-name unrelated courses are not merged.
- Eleventh received ghost evicts oldest inactive entry without dropping personal bests or an active session. Other accounts cannot access private bindings.
- Legacy duplicates with multiple cars/laps retain the fastest compatible personal ghosts, scores, favorites and valid challenge references; failed writes, interrupted migration and reruns never erase unmigrated data.
- Local deletion and cloud retirement survive stale sync, fresh install and explicit recovery; no duplicate resurrection. Published/ranked/inbox data is unchanged.
- Read-only import protection remains; an owned original remains editable. Race conditions remain locked for selected friend challenges only.

## Implementation status (draft PR #825)

- New challenge opens select a verified canonical course; the received replay is stored separately, with ten records per account/course and exact message routing.
- Startup runs migration v1 with the durable local retirement journal. It physically deletes proven legacy duplicate rows after moving scores, personal ghosts, favorites, cup references and compatible last-race references. Recovery mode skips this migration. Failure leaves the completion marker unset.
- Private sync reconciles legacy imported tracks after restore and remaps compatible remote record keys via the local journal. This is not yet a complete cross-device convergence protocol: separately created canonical rows can still have different IDs.
- The API implements an authenticated read-only retirement preview and a tested conditional archive/tombstone batch. The commit operation is not routed or called by clients. Historical Cosmos documents have not been removed. Before exposing the commit operation, finish archive retrieval, account-scoped alias propagation, canonical convergence, record preservation verification and bounded historical cleanup.
- The session uses the exact chosen ghost and supports in-session rematch; the persistent Home Race Again shortcut is not stored for inbox races until it can resolve the exact account/message on restart.
- No production migration or deletion has been performed. Do not merge this draft as a completed cloud cleanup. Validate interrupted local writes, actual IndexedDB transactions, and two-device/clean-install recovery before release.

This document describes the intended complete contract and the implemented subset; it is not a production cleanup report.

## Release-safety follow-up

Newly imported inbox courses use a deterministic ID derived from the verified signed course fingerprint and a stable initial race revision. Existing IDs are not rewritten merely because a new ID format exists. Sync preserves the exact legacy replay before acknowledging an equivalent canonical row or a verified retirement alias; a failed cache write prevents acknowledgement. Legacy private challenge rows are excluded from another account's uploads. Existing independently created canonical IDs, cloud archive retrieval/commit, historical deletion, and persistent exact-message rematches remain release gates.

## Operator-controlled cloud rollout (PR #826)

Cloud mutations are not exposed by the player-facing API. Local IndexedDB migration still runs on launch; private sync only reads and verifies server retirement metadata/archives and remaps local records. The operator migration is versioned in `apps/api/src/migrations/inboxChallengeOperatorV1.ts`; run it through **Actions → Database migrations** on main after compatible API and game releases have been validated.

Provision two GitHub environments before using the workflow:
- `database-migrations-plan`: main-only branch restriction, dedicated Azure federated identity with Cosmos data read access to tracks and players.
- `database-migrations-apply`: main-only, required human reviewer, no self-approval, separate federated identity with track container data writes/deletes and players reads only. Do not reuse broad deployment identities.
- Both environments need AZURE_CLIENT_ID, AZURE_TENANT_ID, AZURE_SUBSCRIPTION_ID variables and the same MIGRATION_ACCOUNT_IDS secret (JSON array of 1–10 Google account subjects). Do not put account identifiers in dispatch input, logs or artifacts. Use a pilot cohort first; enumerate remaining accounts through approved operational tooling.

Run with apply unchecked for a strictly read-only dry run. To apply, dispatch with apply checked, review the plan job summary, then approve the protected apply job. Both jobs check out the same main SHA; the apply job recomputes the exact plan digest and stops if it differs. The workflow is never invoked by PRs, deployment or game startup. No new feature flag.

The migration scans at most 2,000 metadata rows per selected account, retires at most 20 keys per pass and deletes at most 20 previously archived exact duplicates plus the approved historical counterparts of newly retired keys. It requires a verified, already-current immutable inbox canonical destination; preserves existing retirement targets; skips unresolved legacy-only groups. Unique history (different payload hashes) is intentionally retained until a separate replay/revision-aware migration proves it redundant. Score/ghost containers are untouched; the client reads verified aliases to remap their keys. The active duplicate source becomes a small tombstone; a separate archive retains the exact signed payload. A byte-identical legacy document is physically deleted only after the archive is verified, with its approved ETag. No blanket delete or TTL. A pending account deletion blocks migration. Interrupted runs are safely replanned; partial completion requires a new dry run and approval.

Do not apply until CI, real device recovery and protected environment/RBAC setup have been verified. This workflow is not proof that production was migrated.
