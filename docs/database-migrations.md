# Database migrations

Use the existing **Database migrations** GitHub Actions workflow on main. Supply a reviewed migration ID, leave Apply unchecked for the dry run, review its counts, then dispatch with Apply checked. Run another dry run before retiring a completed implementation.

No new Azure roles, repository secrets or credentials are needed. The protected production job reuses Azure OIDC, retrieves and masks the function-specific default key, and verifies anonymous access is rejected. It shares the production API deployment concurrency group.

## Implementing a migration

- Add a narrowly scoped, versioned implementation of DatabaseMigration (defined in migrations/migrationContract.ts) in apps/api/src/migrations and register its ID in migrationRoutes.ts. Unknown IDs fail closed. Never accept arbitrary queries, code, or database commands from the workflow.
- Use existing Cosmos managed identity and storage helpers. Plan must be read-only, bounded and deterministic; return an opaque advancing cursor, operation count, aggregate counts and a private plan payload. Return undefined only at confirmed exhaustion. Reuse migrationAccounts.ts for private track account discovery and account deletion protection when applicable.
- Apply recomputes and verifies the digest (including migration ID and cursor) before invoking the registered implementation. Use conditional writes, verify durable destinations, preserve rollback data, and ensure interrupted runs are safe to retry. The runner replans a batch until its operations reach zero.
- Report only aggregate counts and safe diagnostics; never log IDs, payloads, cursors or credentials. Add focused contract tests for the implementation.
- After a verified production apply and final empty plan, remove the migration-specific writer, planner and obsolete tests. Record its completed ID and retain any compatibility readers or fences required by saved data.

## Completed

| ID | Production apply | Result |
| --- | --- | --- |
| inbox-challenges-v1 | [Run 48227818656](https://github.com/Unschoolers/track-forge/actions/runs/48227818656) | 5 accounts, 5 canonical tracks created, 6 sources retired, 0 remaining operations; no historical rows deleted |

The read-only diagnostic `track-library-audit-v1` is currently registered. Run it with Apply unchecked to count active and retired private track IDs, signed-course duplicate groups (including unmarked imports), possible owned/import layout matches, and missing retirement targets. The possible layout matches are not proof of ownership or authorization to merge. It does not write data. The retired ID returns HTTP 410. A new migration requires only a reviewed implementation and registration, followed by API deployment; the workflow does not need another credential or dedicated script.

## Track library repair v2

The audit run 48231064893 found 4 signed duplicate groups (6 extra imported rows), 2 possible owned/import overlaps and 7 unmarked duplicate-group rows. Run `track-library-repair-v2` in dry-run mode first. It selects a verified same-account authored track (exact signed authored ID, creator and layout) or a marketplace copy with its existing code, then an unnumbered existing import. Distinct marketplace codes and unproven identities are retained and counted. No name-only merging. It retires only duplicate tracks, archiving exact old payloads and fencing their IDs in one partition transaction. Scores and ghosts are left untouched in Cosmos; the existing client retirement mapping reconciles those records. No new record-copying subsystem. Final audit must show no remaining eligible duplicates; report blocked/unproven copies rather than deleting them. Deploy the compatible game client before applying newly broadened retirement proofs.

## Legacy archive cleanup v1

`track-archives-v1` is a separate reviewed migration. It plans one retired-ID tombstone at a time in its account partition, verifies the archived snapshot and final canonical course, extracts the exact signed received replay when present, and atomically creates the replay document, marks the tombstone migrated and deletes its legacy archive with ETag conditions. A deterministically invalid, incompatible, oversized, or replay-free source is discarded with aggregate counts; a missing archive is marked resolved. Storage/SDK errors, identity/address mismatches, changed destination ETags and conflicting replay content stop the migration instead of deleting a potentially valid source. No personal scores or personal best ghosts are deleted; the existing retired-ID mappings continue to route them to their canonical destination.

Deploy the compatible API and release a compatible client first. Existing clients that still request full archives cannot restore after deletion; enforce a minimum compatible release before apply, or otherwise verify all supported clients have upgraded. Run dry-run, review migrated/noReplay/invalid/missing counts, apply, then run a final dry-run. Keep the legacy API reader only during this rollout. The migration touches private account partitions only. After production completion and client-version enforcement, remove the obsolete reader, receipt cache and migration implementation in a follow-up PR. No production cleanup has been executed by this PR.
