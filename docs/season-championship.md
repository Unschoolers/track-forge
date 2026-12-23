# Winter Legends Championship

Players can open Winter Legends Championship from the Cup hub starting December 21, 2026 at 00:00 UTC. The season board shows how many Cups settled, each player's counted and dropped scores, and each player's gap to the leader. The final board displays a trophy on every champion's row. The trophy is part of standings and has no inventory or gifting behavior.

Later championships use the Cup roster saved in their published season. The Cup hub opens the active season's standings, or the latest season the player joined when there is no active season. `GET /trackforge/season-championship` defaults to Winter Legends. The optional `seasonId` selects a published season from its opening instant onward, including after it ends. Every championship uses the same points table and counts at most three results.

## Cup membership and scoring

Four specific verified Cups count. Their stable nominal IDs are independent of effective calendar changes, published titles, and revisions.

| Cup ID | Expected effective close (UTC) |
| --- | --- |
| 20815 | December 28, 2026 |
| 20822 | January 4, 2027 |
| 20829 | January 11, 2027 |
| 20836 | January 18, 2027 |

The 28-day season opens with Red Fury on December 21, 2026 at 00:00 UTC and ends at the fourth scheduled close on January 18, 2027 at 00:00 UTC. The pass uses the server acceptance time of the final verified submission, including the opening instant and excluding the closing instant. The board reads actual windows from the authoritative gate. Moving a Cup does not change its season membership, and the final title waits for settlement of the last eligible Cup.

Weekly ranks use exact elapsed times, and equal times earn the same rank and points. The first ten ranks pay 25, 18, 15, 12, 10, 8, 6, 4, 2, and 1 points respectively. The highest three scores count. Ties on total points compare the best counted result, then the next best, then the third. Players with identical counted results share their season rank and, when final, the title if they are first.

## Authority and history

The authenticated standings request is read-only. It reads each selected Cup's gate and projects only live verified scores within its points cutoff, using the same partition session as the frozen result. Finishes become eligible once the Cup has frozen its ranking and its five-minute grace period has elapsed. Unpublished or finalizing Cups cannot contribute points or complete the season.

Withdrawals and account erasure remove identifiable results from the season board. Their frozen times still determine the other racers' exact weekly ranks. Since standings derive from current eligible score rows, season placements can change after such removals. The board applies community block, moderation, and suspension rules, and returns the top 25 and the authenticated player's placement without exposing account or score IDs. No legacy Cup, client submission, local save, ghost, or proof tape is read.

Season Studio renders the production board against local example placements. The preview never accesses an account, writes progression, or grants a reward.

## Season definitions and Forge Pass releases

Winter Legends remains bundled and immutable. Season Studio can publish new Forge Pass seasons after Winter. Each release has a UUID, revision, title, theme, effective opening and closing times, consecutive nominal Cup IDs, 20 free slots, an optional Advanced lane and a welcome collectible. Use existing cards, reactions, sleigh and paint spins. A collectible may appear only once in a season. The schedule must provide enough UTC dates and Cups to reach all 20 levels.

Owners save private drafts, then publish the exact saved revision. The API checks the current effective Cup windows, including automatic Cup forecasts, against the proposed dates. Publication rejects overlapping windows and shared Cup IDs. Cup date changes that would move reserved weeks are guarded. Publication and cancellation close five minutes before opening, matching the Cup edit buffer. A server can reuse its current partition observation for one minute. Each request still evaluates the effective dates against the server clock. Published definitions cannot be edited, and live or ended releases cannot be cancelled. The server selects the active season at the opening instant and excludes the closing instant, without an owner session or scheduled job.

### Storage and compatibility

The owner-only `GET /trackforge/admin/seasons` returns records and 26 current or upcoming Cup windows. `POST` accepts an action, full definition and UUID operation ID, and returns the updated record with an incremented revision. Retry an uncertain command with the same operation ID. Conflicting revisions require a reload. The registry uses the existing Cosmos inbox container in a dedicated partition, with conditional writes, a shared Cup schedule lock for publication, at most 64 records and a rolling audit of 256 changes.

Player responses expose only published definitions and omit inactive Advanced rewards. The active definition is resolved by server time. Existing Winter progress remains in `forgePass`. New seasons use `seasonPasses` with a pinned definition and its progress, and `currentSeason` is account metadata. Earned spins remain available after the season ends. Drafts and cancelled records stay private.

Deploy the compatible API before the game and dashboard. Preserve the registry and pinned player passes during rollback. Review scheduled releases before reverting the API, since older servers cannot interpret new season progression. Cancel future releases when appropriate, and retain compatible server support for active or earned rewards.

### Live presentation

The owner can POST independent music and poster edits to the seasons route. The registry stores optional assignments alongside immutable definitions. Each edit compares the prior selection and uses the registry ETag. Publishing preserves assignments without changing the pass revision for presentation edits. Only bundled track IDs and published Content Studio background revisions are accepted. A null selection clears an override.

The public GET /trackforge/season-media returns only the currently active season ID, track, poster and refresh interval. The client shares that request across the promotion, pass and home music. Audible Home playback refreshes within a minute or at the next season boundary. Reopening the pass after refresh picks up new artwork. Offline clients use the standard song and bundled artwork. Deploy the API before the dashboard and game. No storage setup or player migration is required.

## Collectible home backgrounds

Every published season has a free account-owned welcome background, independent of the existing pass welcome slot, daily quests, and the Advanced lane. At the first successful authenticated inventory sync during the published UTC window, the registry pins the bundled home scene: the cozy winter hearth for winter-themed seasons or the night circuit for other themes. Startup banners and promotional posters never determine a home background award. This covers previously active players, late joiners and guests alike; there is no Inbox claim, pass reset, or direct client grant. Eligibility ends with the season, so accounts that never sync during it do not receive historical backgrounds. Additional custom scenes belong on the reward track, independently of promotional media.

The initial Winter Legends release used the startup banner by mistake. On the next online inventory sync, existing Winter welcome owners retain their acquisition date and selection when their incorrect artwork is corrected to the canonical `theme:hearth` scene, including after the season ends. No additional reward or pass progress is granted by the correction; previously cached `theme:winter` renders the hearth on the updated client until inventory reconciles.

Content Studio backgrounds can also be assigned as collectible rewards in the Season Studio lineup on the existing Free/Advanced levels or configurable welcome slot. Bundled scenes and published uploads are selectable; exact uploaded revisions are validated before publication. Each background's identity is content-derived (bundled scene ID or asset ID plus revision), not the season ID. Multiple backgrounds in a season can be earned independently, and reusing an identical collectible never creates another ownership entry. Account ownership retains the original season, artwork and acquisition time; reward grants do not unlock or reset levels outside the normal pass transitions. Admin gifting is deliberately unavailable for these season-earned cosmetics.

The Home customization editor lists owned backgrounds and the always-available default. Racer sticker placement remains independent. Equip validates ownership and uses the normal account revision. The client can keep the already-confirmed artwork during a temporary disconnect when its account identity remains verified; uncached artwork or an unavailable image uses the default. The selected background follows the account, including guest account retention and ordinary no-merge account replacement.

The additive background capability on progression requests lets compatible clients receive the new reward definitions. Legacy clients do not receive unsupported season definitions; no spin or reward is invented as a substitute. Deploy compatible API, admin and game before publishing a background-bearing season. The live season's existing reward track remains immutable: existing players obtain the automatic welcome collectible without changing slots. Do not remove published or bundled collectible images.
