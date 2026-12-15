# Database migrations

Use **Admin → Operations → Migrations** for owner-authorized migration batches. The catalog is supplied by the reviewed server registry; completed IDs are shown separately. Start with a read-only dry run, inspect aggregate counts, then use Review apply and Confirm apply for the current batch. After each successful apply the console replans the same cursor; proceed to the next batch when no operations remain. Read-only scans may advance without writing. A scan reaching exhaustion does not by itself certify that all operations were applied: run from the start again and verify zero pending/blocked operations before retiring code. Refresh or reenter the console to restart after any error. No raw queries or function keys are exposed in the browser.

The existing **Database migrations** GitHub Actions workflow on main remains the fallback; do not run both operators concurrently. Supply a reviewed migration ID, leave Apply unchecked for the dry run, review its counts, then dispatch with Apply checked. Run another dry run before retiring a completed implementation.

No new Azure roles, repository secrets or credentials are needed. The protected production job reuses Azure OIDC, retrieves and masks the function-specific default key, and verifies anonymous access is rejected. It shares the production API deployment concurrency group.

## Implementing a migration

- Add a narrowly scoped, versioned implementation of DatabaseMigration (defined in migrations/migrationContract.ts) in apps/api/src/migrations and register its ID in `apps/api/src/migrations/migrationRoutes.ts`. Unknown IDs fail closed. Never accept arbitrary queries, code, or database commands from the workflow.
- Use existing Cosmos managed identity and storage helpers. Plan must be read-only, bounded and deterministic; return an opaque advancing cursor, operation count, aggregate counts and a private plan payload. Return undefined only at confirmed exhaustion. Reuse migrationAccounts.ts for private track account discovery and account deletion protection when applicable.
- Apply recomputes and verifies the digest (including migration ID and cursor) before invoking the registered implementation. Use conditional writes, verify durable destinations, preserve rollback data, and ensure interrupted runs are safe to retry. The runner replans a batch until its operations reach zero.
- Report only aggregate counts and safe diagnostics; never log IDs, payloads, cursors or credentials. Add focused contract tests for the implementation.
- After a verified production apply and final empty plan, remove the migration-specific writer, planner and obsolete tests. Record its completed ID and retain any compatibility readers or fences required by saved data.

## Completed

| ID | Production apply | Result |
| --- | --- | --- |
| inbox-challenges-v1 | [Run 48227818656](https://github.com/Unschoolers/track-forge/actions/runs/48227818656) | 5 accounts, 5 canonical tracks created, 6 sources retired, 0 remaining operations; no historical rows deleted |
| track-library-repair-v2 | [Run 48234451263](https://github.com/Unschoolers/track-forge/actions/runs/48234451263) | 8 applied, 0 pending or blocked |
| track-archives-v1 | [Run 48718516489](https://github.com/Unschoolers/track-forge/actions/runs/48718516489) | 14 applied, 0 pending; [final dry run](https://github.com/Unschoolers/track-forge/actions/runs/48718894126) confirmed 0 pending |
| weekly-cup-history-v1 | Owner Admin Center, December 13, 2026 (local time) | Owner reported a complete final dry run with zero pending operations in every batch; no independent production audit was available in this session. |

The read-only diagnostic `track-library-audit-v1` is currently registered. Run it with Apply unchecked to count active and retired private track IDs, signed-course duplicate groups (including unmarked imports), possible owned/import layout matches, and missing retirement targets. The possible layout matches are not proof of ownership or authorization to merge. It does not write data. Retired IDs return HTTP 410. A new migration requires only a reviewed implementation and registration, followed by API deployment; the workflow does not need another credential or dedicated script.

## Completed track archive migrations

The repair and archive conversion implementations have been retired after their verified production runs. Retired-ID fences, alias remapping and signed replay synchronization remain active.

The Admin console uses the existing owner session, exact Admin origin check and the same plan/digest executor as the function-key workflow. Each apply is independently authorized; no client-side bypass, arbitrary migration ID execution, automatic writes or persistent browser run history. The API registry must still be updated by a reviewed deployment. Career's 50-level progression change needs no migration registration because levels are derived from unchanged lifetime XP.

## Weekly Cup history migration

The owner-approved `weekly-cup-history-v1` migration freezes closed bundled Cup weeks only. Each batch reads one week by point ID and plans a create-only, SHA-256-revisioned manifest in the existing inbox container. It uses a reserved non-account partition `weekly-cup:<week>`, ID `manifest`, and permanent TTL; no player documents, ranks or rewards are changed. A matching existing manifest is a no-op; any differing definition or storage error stops the migration.

The migration-specific planner and writer are retired after the owner's reported final zero-operation scan. Both migration entrypoints return HTTP 410; the shared manifest reader, digest, partition identity and bundled fallback remain intact. Existing manifests are never deleted. The active legacy week was excluded by design and remains protected. The daily Cup scheduler archives missing closed legacy weeks up to the first managed event, including the final active legacy week after rollover. The closure is create-only, bounded to 52 legacy weeks, and never rewrites existing manifests or opens admission. Keep bundled definitions unchanged until the closure has completed. Do not rerun the retired migration against remote events. The persisted snapshot contains the existing calendar's resolved car, course IDs, UTC boundaries and reward references. Retirement does not enable publication.
