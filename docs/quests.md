# Daily and weekly quests

Paint cans are an offline, installation-local cosmetic currency. Quests do not change car or AI performance. Paint shop offers 16 colors, four exclusive new unlocks per car, each costing 100 cans of that exact color. Existing owned paints remain equippable. The factory color is always free. Purchased colors may be equipped and removed without additional cost. Purchases and equipped selections commit with the balance in the same ledger. The original four car identities, handling, AI and network protocol are unchanged; custom paint is visible locally on the player vehicle and in the garage preview. Remote peers, car-selection flyover and ghosts retain original artwork. Hue-selective recoloring preserves neutral pixels and transparency; inspect the actual four assets on mobile before release. Selected textures are built once on race scene creation and removed on teardown, not generated during rendering.

| Quest | Daily target / cans | Weekly target / cans |
| --- | --- | --- |
| Build a track | 1 / 2 | 3 / 5 |
| Finish a race | 3 / 1 | 15 / 5 |
| Win a race | 1 / 2 | 5 / 5 |
| Finish multiplayer | 1 / 2 | 3 / 5 |
| Beat a ghost | 1 / 2 | 3 / 5 |

Completing all five unlocks a separate 2-can bonus per period (11 daily, 27 weekly; 104 maximum per full week). Tap each completed quest's spray can (including the bonus) to redeem it. Each can is independently drawn with equal probability from the 16 colors. Completion does not change the wallet. UTC midnight / Monday UTC midnight reset progress and unredeemed rewards; existing balance survives. The local clock is not a secure authority; backwards clock changes do not reopen previous periods. No account, server, paid currency or online anti-cheat is introduced.

The editor credits successful saves that turn an incomplete local track into a race-ready one; imported originals, built-ins and copying an already valid track do not count. Track IDs are deduplicated within a period. Race finishes count once through the existing result transition; abandoned races, invalid times and boost practice do not. A competitive normal/Cup first place counts as a win, Nearby completion counts as multiplayer; finalized Nearby standings also grant a win when the player strictly beats at least one finishing opponent (a tie or everyone disconnecting does not qualify), and beating the actual pre-race ghost time is required for ghost credit.

A versioned single storage write contains progress and the balance, preventing a partial reward commit. Unreadable data is not overwritten, failed commits do not award cans, and the quest screen exposes errors. This storage is separate from preferences and track data.

Verification: domain tests cover caps, both bonuses, rollover, event eligibility and failed commits; a DOM test covers the quest screen. Run the standard verification gates and inspect mobile layout before merge. Rollback removes the feature without changing existing save formats.

After a qualifying race or track save, a notice can report that a reward is ready to redeem. The home menu shows the number of ready rewards. Claims include the displayed period ID to reject stale taps at rollover, and claiming and crediting the wallet are a single write. Version 1 ledgers automatically paid completed rewards: decode them as version 2 with completed rewards already claimed, preserving balance, progress and paint ownership. The existing storage key is retained. The quest screen uses the shared LiquidGlass.dev optical adapter on independent claim controls and the close button, with a static artwork backdrop and the existing Low/accessibility fallback. Version 3 replaces each positive v1/v2 generic balance with exactly 10 cans per color (160 total); zero balances receive none. The migration is persisted before displaying the inventory and never repeats. Downgrading to an older reader after a v3 write is not supported; do not revert the schema without a compatibility reader.

The mobile quest screen shows one period at a time, selects a period with redeemable rewards on entry, keeps the selected period during redemption, and presents the wallet separately from pending cans. Reset times are shown in local time with the original UTC timestamp available as the title. The tab group uses one shared refraction lens; independent available rewards retain their own action lenses.

Menu taps produce a small glass glint and ripple (never on live driving or editor canvas input). A successful committed redemption creates colored spray particles and sends up to five spray-can glyphs toward the wallet. The UI compares the committed before/after claim rather than trusting a click. The decorative viewport layer is pointer-transparent, survives modal re-render, caps concurrent bursts at five, scales particle count on Low graphics, and is removed on host teardown or reduced-motion preference. No gameplay or currency logic is changed.

Color inventory and wallet totals persist atomically. The 4×4 spray-can atlas is ordered as PAINT_IDS. The total wallet is retained for display compatibility, not accepted as payment. Matching paint costs 100; no rarity weighting, trading or physics changes. Legacy owned colors are grandfathered even outside the new exclusive palette.
