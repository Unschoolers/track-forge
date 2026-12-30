# Playground and Arcade

**Players** open **Home → Arcade → Mini Games** after the first course is published. The menu lists only live games. Guests can play and read scores. Registered players can choose **Verify & post** after an eligible run. Leaving without posting discards that run. The server stores only each player's best verified score for the current edition and shows the top ten and the player's best.

**The owner** signs in to the game with the configured admin account. Open **Editor menu → Playground**. Pick a starter course or the current draft, select a game, then tap **Play**. After a run, **Play again** repeats the challenge and **Edit track** returns to the same editor state. Use **Edit** while driving to abandon an attempt. Pause freezes the simulation clock and restart resets the attempt.

## Making a course

| Game | In the editor | During play |
| --- | --- | --- |
| Time Bomb | Draw a sprint or circuit with usable checkpoints. Use the Race Analysis arrows to highlight each section and set its seconds. Allow up to 300 seconds in total. | Start with the first section’s seconds. Each checkpoint adds the next section’s seconds to the unused time. Beat the fuse to defuse the bomb. |
| Coin Rush | Tap to place up to 64 coins, including away from the road. Tap near a coin to remove it. On an empty draft a temporary starting strip provides a spawn. | Collect as many different coins as possible before time runs out. Each pickup counts, even if you miss another coin. Collecting every coin ends the round early. |
| Precision Jump | Draw a valid jump ramp and tap to move the bullseye. | The first landing from a ramp gives the distance to the center. A landing within 80 world units hits the target. |

Coin Rush and Precision Jump accept 1–300 whole seconds. Both default to 60 seconds. In all three games, hold **Brake** for a quarter second at a stop to reverse. Release to slow down and resume forward driving.

On the objective map the green dot marks the start. Blue dots show gates and purple dots show ramp lips. Pinch or scroll to zoom, drag to pan and tap the fit control to reset the view. Coins and targets must be on dry terrain. The editor checks geometry and water, but creators should drive their levels to check reachability.

## Saving and reopening

Choose **My levels**, enter a name and tap **Save copy**. Each save takes a snapshot of the course and objectives. Later edits to the source track leave that copy unchanged. From any editable track, open **My levels** and tap a saved name to load it. Use the trash button and confirm to remove that one copy.

Levels stay on this device in the current app or browser profile. They do not sync or follow an account. Clearing app or site data removes them. The separate `wheeligans-playground` IndexedDB database opens only when the library is used. Its versioned records use the existing course codec and validated objectives. Writes return after transaction commit. Unrecognized records are preserved.

Objective changes have their own undo and redo history per game and source. Save a copy before switching to another level, opening another track in Playground or reloading the app. Saving or sharing a track carries only the ordinary track data. Coin Rush tokens count toward the attempt score only.

## Publishing and replacing a course

1. Test a course in Playground. In **My levels**, save a copy and choose **Send to Studio** beside that copy. This sends a snapshot to the private library. Saving locally alone never uploads anything.
2. Sign in to the separate admin dashboard. Open **Studio → Arcade Studio**. Each game offers only matching drafts. Select one, check the preview and confirm **Publish**.
3. To override the live selection, send a new copy or choose a previous one. Check **Replace course** and confirm. The previous version stops accepting scores, and the published version gets a new leaderboard. The other games are unaffected.
4. **Unpublish** removes one game from Home. With no live courses, the Arcade entry disappears on catalog refresh. The saved local copy and private Studio draft remain available.

Studio checks the expected revision and Cosmos ETag. If a second admin window publishes first, refresh before making a new selection. Discovery reads names and revisions on Home with a short cache. Course and leaderboard reads check the publication again. A run already underway may finish locally, but can only post to its original live revision.

## Verified scores

Choose any car in Arcade. Its saved Garage tuning applies for the run. Each course revision has one leaderboard across all cars. Each personal best records the driver, car and exact stat allocation or Stock. A slower retry leaves the original setup intact. Playground uses the editor driver's car and tuning. Pause freezes the run. Restart discards the input recording. Automatic recovery still follows the car rules. Manual recovery is disabled during ranked Arcade attempts.

| Game | Eligible run | Rank order |
| --- | --- | --- |
| Time Bomb | Finish before the deadline | Lowest finish time |
| Coin Rush | Collect at least one coin, then finish or reach the time limit | Most distinct coins, then earliest final pickup |
| Precision Jump | First ramp landing within the target | Nearest to center, then fastest landing |

The game sends the course kind, publication revision and a bounded control recording with its car and optional Garage allocation. The API authenticates the player, loads that immutable course, replays the inputs in an isolated worker and computes the score. The verifier checks the car, tuning revision and point budget before deriving vehicle physics. The submitted body cannot supply a track, physics overrides, score or player identity. The recording is transient. The player can retry an unconfirmed submission. Previous boards remain isolated by publication revision. Account removal includes Arcade records.

### Compatibility

Deploy the API before the client. Version 2 Arcade proofs include the build and support reversing. Version 1 proofs retain stock Blue and the original brake behavior on courses with legacy clocks. Existing levels keep their uniform checkpoint grants or 60-second defaults. Regular race proofs and physics versions are unchanged. No old board entries need migration. Before rolling back the API, withdraw courses using new clocks and restore the previous client.

## Execution boundaries

- The editor loads the panel on demand. Starting a game imports the launch code, which uses the editor test-drive checks, selected car and tuning. Attempts use the existing practice-only lifecycle. They produce no race records, ghosts, replay submissions, rewards or currency.
- The session binds one step at startup. Ordinary sessions keep their existing step function. Only Playground wraps the deterministic race step. The wrapper consumes simulation events and elapsed time, independent of the rendering frame rate. Free driving ignores route finishes and missed gates while retaining vehicle physics and water recovery.
- The scene loads the objective renderer only for games that use it. Coins share one graphics object. Collection changes trigger a redraw and scene shutdown removes the listener. Time Bomb reuses the standard checkpoint renderer. Only an expired fuse plays the scene-owned blast at the final car position. Its particles and shader run after the last simulation tick. Reduced motion removes camera shake and flying fragments. The objective HUD and map belong to the active preview.
- Keep the shared race tick, normal scene update and regular HUD update free of game lookups, event scans and per-frame branches. Keep rules outside the track format, physics version and competitive replay contracts.

## Adding a game

1. Add a discriminated rules variant in `src/domain/playground/model.ts`. Supply the matching starter, validation and objective positions in `levels.ts`. The starter catalog is keyed by game kind.
2. Implement a policy in `run.ts` and register it in `playgroundPolicy`. Choose timed route or free driving. Use the provided before/after player state and events. Leave pause, retry, exit and session ownership to the shared runner.
3. Add draft defaults in `src/application/playground/workshop.ts` and required course checks in `prepare.ts`. Add a corresponding entry to `src/ui/playground/catalog.ts`. The game picker is generated from the catalog.
4. Extend the game-specific controls, map, counter, result and objective renderer where needed. Keep all game-specific rendering behind the existing lazy imports.
5. Register the publication kind in `src/domain/playground/arcade.ts`. Define proof eligibility, the server scorer and rank ordering, the course instructions and score format. Studio slots and the live picker follow the catalog.
6. Cover timing boundaries, recovery, restart, course validation and practice-only isolation. Run the focused suites below and preview the `editor-playground` and `arcade` menus in portrait and landscape. Verify a normal race after exiting.

```sh
npx vitest run tests/domain/playgroundRun.test.ts tests/application/playgroundPreparation.test.ts tests/application/editorTestDrive.test.ts tests/ui/playground.test.ts tests/infrastructure/indexedDbPlaygroundStore.test.ts tests/application/arcadeManualRecovery.test.ts tests/application/arcadeClient.test.ts tests/ui/arcade.test.ts
npm --prefix apps/api run build
(cd apps/api && npx vitest run tests/arcade)
```
