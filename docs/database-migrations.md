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
| track-library-repair-v2 | [Run 48234451263](https://github.com/Unschoolers/track-forge/actions/runs/48234451263) | 8 applied, 0 pending or blocked |
| track-archives-v1 | [Run 48718516489](https://github.com/Unschoolers/track-forge/actions/runs/48718516489) | 14 applied, 0 pending; [final dry run](https://github.com/Unschoolers/track-forge/actions/runs/48718894126) confirmed 0 pending |

The read-only diagnostic `track-library-audit-v1` is currently registered. Run it with Apply unchecked to count active and retired private track IDs, signed-course duplicate groups (including unmarked imports), possible owned/import layout matches, and missing retirement targets. The possible layout matches are not proof of ownership or authorization to merge. It does not write data. The retired ID returns HTTP 410. A new migration requires only a reviewed implementation and registration, followed by API deployment; the workflow does not need another credential or dedicated script.

## Completed track archive migrations

The repair and archive conversion implementations have been retired after their verified production runs. Retired-ID fences, alias remapping and signed replay synchronization remain active.
