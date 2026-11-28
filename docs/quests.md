# Daily and weekly quests

Paint cans are an offline, installation-local cosmetic currency. Quests do not change car or AI performance. Paint shop offers four optional colors per car, each costing 10 cans. The factory color is always free. Purchased colors may be equipped and removed without additional cost. Purchases and equipped selections commit with the balance in the same ledger. The original four car identities, handling, AI and network protocol are unchanged; custom paint is visible locally on the player vehicle and in the garage preview. Remote peers, car-selection flyover and ghosts retain original artwork. Hue-selective recoloring preserves neutral pixels and transparency; inspect the actual four assets on mobile before release. Selected textures are built once on race scene creation and removed on teardown, not generated during rendering.

| Quest | Daily target / cans | Weekly target / cans |
| --- | --- | --- |
| Build a track | 1 / 2 | 3 / 5 |
| Finish a race | 3 / 1 | 15 / 5 |
| Win a race | 1 / 2 | 5 / 5 |
| Finish multiplayer | 1 / 2 | 3 / 5 |
| Beat a ghost | 1 / 2 | 3 / 5 |

Completing all five adds 2 cans per period (11 daily, 27 weekly; 104 maximum per full week). Quests are independent and auto-awarded, without claim buttons. UTC midnight / Monday UTC midnight reset progress; existing balance survives. The local clock is not a secure authority; backwards clock changes do not reopen previous periods. No account, server, paid currency or online anti-cheat is introduced.

The editor credits successful saves that turn an incomplete local track into a race-ready one; imported originals, built-ins and copying an already valid track do not count. Track IDs are deduplicated within a period. Race finishes count once through the existing result transition; abandoned races, invalid times and boost practice do not. A competitive normal/Cup first place counts as a win, Nearby completion counts as multiplayer; finalized Nearby standings also grant a win when the player strictly beats at least one finishing opponent (a tie or everyone disconnecting does not qualify), and beating the actual pre-race ghost time is required for ghost credit.

A versioned single storage write contains progress and the balance, preventing a partial reward commit. Unreadable data is not overwritten, failed commits do not award cans, and the quest screen exposes errors. This storage is separate from preferences and track data.

Verification: domain tests cover caps, both bonuses, rollover, event eligibility and failed commits; a DOM test covers the quest screen. Run the standard verification gates and inspect mobile layout before merge. Rollback removes the feature without changing existing save formats.

After a qualifying race or track save, the existing notice surface reports newly earned cans immediately, including completion bonuses. Failed ledger commits show an error instead of announcing a reward. The home balance and quest progress reflect the committed ledger; opening the quest screen does not replay the award notice.
