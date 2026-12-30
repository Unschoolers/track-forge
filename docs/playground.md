# Playground

Open **Editor menu → Playground**. Pick a starter course or the current draft, select a game, then tap **Play**. After a run, **Play again** repeats the challenge and **Edit track** returns to the same editor state. Use **Edit** while driving to abandon an attempt. Pause freezes the simulation clock and restart resets the attempt.

## Making a course

| Game | In the editor | During play |
| --- | --- | --- |
| Time Bomb | Draw a sprint or circuit with usable checkpoints. Set the initial fuse and the bonus per gate. | Cross checkpoints in order to add time. Cross the finish before the fuse reaches zero. |
| Coin Rush | Tap to place up to 64 coins, including away from the road. Tap near a coin to remove it. On an empty draft a temporary starting strip provides a spawn. | Collect as many different coins as possible in 60 seconds. Collecting all of them ends the round early. |
| Precision Jump | Draw a valid jump ramp and tap to move the bullseye. | The first landing from a ramp gives the distance to the center. A landing within 80 world units hits the target. The attempt expires after 60 seconds. |

The green dot marks the start. Blue dots show gates and purple dots show ramp lips. Pinch or scroll to zoom, drag to pan and tap the fit control to reset the view. Coins and targets must be on dry terrain. The editor checks geometry and water, but creators should drive their levels to check reachability.

## Saving and reopening

Choose **My levels**, enter a name and tap **Save copy**. Each save takes a snapshot of the course and objectives. Later edits to the source track leave that copy unchanged. From any editable track, open **My levels** and tap a saved name to load it. Use the trash button and confirm to remove that one copy.

Levels stay on this device in the current app or browser profile. They do not sync or follow an account. Clearing app or site data removes them. The separate `wheeligans-playground` IndexedDB database opens only when the library is used. Its versioned records use the existing course codec and validated objectives. Writes return after transaction commit. Unrecognized records are preserved.

Objective changes have their own undo and redo history per game and source. Save a copy before switching to another level, opening another track in Playground or reloading the app. Saving or sharing a track carries only the ordinary track data. Coin Rush tokens count toward the attempt score only.

## Execution boundaries

- The editor loads the panel on demand. Starting a game imports the launch code, which uses the editor test-drive checks, selected car and tuning. Attempts use the existing practice-only lifecycle. They produce no race records, ghosts, replay submissions, rewards or currency.
- The session binds one step at startup. Ordinary sessions keep their existing step function. Only Playground wraps the deterministic race step. The wrapper consumes simulation events and elapsed time, independent of the rendering frame rate. Free driving ignores route finishes and missed gates while retaining vehicle physics and water recovery.
- The scene loads the objective renderer only for games that use it. Coins share one graphics object. Collection changes trigger a redraw and scene shutdown removes the listener. Time Bomb reuses the standard checkpoint renderer. The objective HUD and map belong to the active preview.
- Keep the shared race tick, normal scene update and regular HUD update free of game lookups, event scans and per-frame branches. Keep rules outside the track format, physics version and competitive replay contracts.

## Adding a game

1. Add a discriminated rules variant in `src/domain/playground/model.ts`. Supply the matching starter, validation and objective positions in `levels.ts`. The starter catalog is keyed by game kind.
2. Implement a policy in `run.ts` and register it in `playgroundPolicy`. Choose timed route or free driving. Use the provided before/after player state and events. Leave pause, retry, exit and session ownership to the shared runner.
3. Add draft defaults in `src/application/playground/workshop.ts` and required course checks in `prepare.ts`. Add a corresponding entry to `src/ui/playground/catalog.ts`. The game picker is generated from the catalog.
4. Extend the game-specific controls, map, counter, result and objective renderer where needed. Keep all game-specific rendering behind the existing lazy imports.
5. Cover timing boundaries, recovery, restart, course validation and practice-only isolation. Run the focused suites below and preview the `editor-playground` menu in portrait and landscape. Verify a normal race after exiting.

```sh
npx vitest run tests/domain/playgroundRun.test.ts tests/application/playgroundPreparation.test.ts tests/application/editorTestDrive.test.ts tests/ui/playground.test.ts tests/infrastructure/indexedDbPlaygroundStore.test.ts
```
