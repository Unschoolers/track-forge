# Winter Legends and Weekly Cups implementation plan

**Goal** — Let solo racers advance the pass, give each verified drive a reachable opponent, connect four Cups into a championship and show organizers what happened.

**Architecture** — Keep official times and eligibility on the server. Count the same verified completion once per player and Cup. Use the existing inventory write and receipt paths for the pass, frozen Cup results for points and read-only aggregates for analytics. Keep preview data isolated. Use the existing TypeScript game, Azure Functions, Cosmos DB, Liquid Glass and Vitest.

## Phase 1 · Contracts and parallel ownership

The reference contracts are [quests](../../quests.md), [Cup rules](../../cup-mode.md), [verification](../../weekly-cup-anti-cheat.md), [calendar](../../cup-early-advance.md) and [admin](../../admin-dashboard.md).

- [x] **Pass** — Test two versus three distinct daily targets, a fourth and fifth target, concurrent Cup and daily progress, and level 20. Extend `src/domain/progression/forgePass.ts` with separate Cup credits while retaining UTC daily IDs and level-based spin keys. Apply a credit only for a finish accepted during the season, using its trusted timestamp even on recovery. Preserve both five-target bonuses. Show a separate automatic objective under Weekly only, and update the preview.
- [x] **Standings** — Test shared ranks, a missed Cup, an excluded score, equal totals and a delayed close. Score the top ten 25/18/15/12/10/8/6/4/2/1, keep the best three of four, compare counted finishes, then share rank. Start at Red Fury on December 21, 2026 at 00:00 UTC. Keep four stable Cup identities through January 18, 2027 at 00:00 UTC. Read frozen ranks only after settlement. Respect erased and hidden names. Show gaps and the champion in Championship. Keep existing cards and XP unchanged.
- [x] **Rivals API** — Extend the verified replay lookup with a strictly faster opponent, personal best, confirmed friend or leader. Check authorization, moderation, revision and replay identity for every round. Test tied times, blocked relationships, stale projections and missing data. Preserve the original contract for older clients.
- [x] **Rivals UI** — Start with the nearest faster racer. Show the selection and let players switch ahead of a new attempt. Keep the choice stable during a run and explain a solo fallback. Test account changes and unavailable ghosts. Never affect input capture, physics or scoring.
- [x] **Cup analytics** — Compare official starts, completions, returners, attempts, round progress and elapsed participation where supported by server evidence. Publish only aggregate counts with freshness and coverage. Verify retries, sparse histories, recovery, owner authorization and an empty snapshot.
- [x] **Season analytics** — Report the pass level distribution, daily and Cup contributions and completion. Account for reward service errors separately from missing grants. Check that refreshes do not duplicate progress, expose personal data or query every player on page load.

## Phase 2 · Integration and review

- [ ] Integrate each branch in dependency order. Review shared Cup routes, client ports, admin navigation and the completion handoff. Validate new seasonal mechanics in the registry and simulator. Avoid feature flags and new reward paths.
- [ ] Run focused Vitest tests in both packages, `npm run verify:standards -- origin/main`, then combined frontend, API and admin builds and regression suites. Keep cyclomatic complexity at most 20 and cognitive complexity at most 15. Verify 320px portrait and short landscape touch access.
- [ ] Check a single integration PR against current main. Record remaining release checks, including the minimum compatible client for new spin eligibility, live Cosmos query costs and real-device replay behavior. Deployment and merging are separate decisions.
