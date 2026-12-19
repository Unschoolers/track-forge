# Guest implementation checkpoint — 2026-12-19

## Integrated contract
- Android supports online guest acquisition, recovery and progression through the authoritative cloud economy. Offline play has no new progression. Browser/desktop guest acquisition remains unavailable until equivalent secure recovery storage exists.
- Existing numeric Google owners retain their original partitions and progression. No migration or automatic merging. A guest linking to an existing Google account receives a conflict with an explicit switch/cancel choice.
- A new Google subject can bind to the immutable guest owner. Subject reservations, conditional identity transitions and issued session kinds fence new-code sign-in and upgrade races. The old guest token and recovery secret cannot authorize registered gameplay. A verified matching Google proof can recover a partially completed link.
- Only **unregistered** guests expire after 30 days since their last validated activity (not since account creation), plus the one-hour activity-write grace. Existing Google owners and upgraded registered accounts never qualify. Retention depends on account kind, not the authentication provider; future sign-in methods follow the same registered-account rule. Explicit deletion uses conditional owner jobs and durable tombstones for guest-derived IDs; linked deletion also retires the matching Google binding. The timer scans one bounded page at a time with a persisted continuation and processes queued jobs independently.
- Guest profile uses initials and registered-only features show the shared secure-account prompt. Confirmed local reset or account switching never silently merges progress.

## Compatibility and limitations
- Numeric Google sessions are admitted under a durable legacy reservation before new-code writes; existing sessions keep numeric ownership. This adds a binding lookup to authenticated legacy requests.
- Legacy footprint audit checks candidate-attributable records, sessions and player data. Orphan verified ghosts without owner/leaderboard information cannot be attributed and are left untouched. The audit is not a global snapshot. Legacy requests already admitted by an old deployment may commit after a scan; a detected collision fails closed, preserving both partitions rather than silently switching ownership. A committing collision may require operator reconciliation after verifying quiescence; do not automatically delete or rewrite either partition. Deploy backend before releasing the compatible APK and avoid overlapping old backend instances during rollout.
- Cleanup uses the established grace and two bounded sweeps with a permanent guest tombstone. A pre-admitted cross-container write could still commit after both sweeps; tombstones prevent renewed access, not mathematical proof of physical erasure of arbitrarily delayed writes. No production cleanup is run from tests.
- Native Android credential storage uses an isolated Keystore alias and no-backup file; native compile and device smoke tests are required before publishing an APK. Guest is not activated on itch.io or desktop.
- No new feature flag, live migration, or production deployment has been performed by this PR.

## Verification
Run the complete frontend/API suites, standards preflight against main, dependency graph, Android compile and relevant mobile component tests. See PR #1076 for exact results and outstanding environment limitations.
