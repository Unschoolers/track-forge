# Arcade tracks and Studio

**Players** open **Home → Arcade → Mini Games** after the first course is published. The menu lists only live games. Guests can play and read scores. Eligible runs by signed-in players verify automatically before returning to the challenge. If verification fails, choose **Retry** or close Arcade to leave without confirmation. The server stores only each player's best verified score for the current edition and shows the top ten and the player's best. The Arcade menu reuses the Cup podium for the top three in server order, with game-specific scores. The leaderboard icon expands the full standings (car, tuning and tie-break details). The player’s off-list best remains visible. Arcade continues to use the existing local avatar for the signed-in player and initials for other entries; no new profile reads or ranking rules.

In **Creator Workshop → New Track**, choose **Circuit** or **Point to point**. Both create standard races by default. Only the owner sees the optional game choices under **Point to point**. Select **Time Bomb**, **Coin Rush** or **Precision Jump**, then tap **Create track**.

The title shows the current game. Edit the road, scenery and objectives on one canvas with shared undo and redo. **Play** runs the current draft with your Garage setup. Finish or tap **Edit** to return to that exact draft. Pause freezes the simulation clock and restart resets the attempt.

## Making a course

| Game | In the editor | During play |
| --- | --- | --- |
| Time Bomb | Draw a point-to-point route with usable checkpoints. Open **Times**. Tap a road section or use the Race Analysis arrows to highlight it and set its seconds. Choose **Checkpoints** to change the gates. The 300-second total includes every checkpoint, even with default times. | Start with the first section’s seconds. Each checkpoint adds the next section’s seconds to the unused time. Beat the fuse to defuse the bomb. |
| Coin Rush | Open **Props → Coins** and tap to place up to 64 coins, including off the road. On an empty draft a temporary starting strip provides a spawn. | Collect as many different coins as possible. Cross the finish line forward with at least one coin to end the run, even if you skipped checkpoints. With zero coins you can keep driving. Collecting every coin or running out of time also ends the run. |
| Precision Jump | Draw a valid jump ramp and place the bullseye with **Props → Target**. | The first ramp landing scores the distance from the car’s center to the bullseye. The default target radius is 80 world units. |

After a Precision Jump landing, the cyan dot marks the exact center of the car at touchdown. The line joins it to the bullseye. The camera holds both in view for a five-second reveal, including on a miss. Reduced motion uses a still view. Scoring and replay capture stop at touchdown. The reveal only delays the return to Arcade or the editor.

Coin Rush and Precision Jump accept 1–300 whole seconds. Both default to 60 seconds. In all three games, hold **Brake** for a quarter second at a stop to reverse. Release to slow down and resume forward driving.

Select a coin or target to drag, resize or remove it. **Done** brings back the time limit. The marker and the pickup or landing radius scale together from 50% to 150% in the editor, preview, live game and verifier. Older levels use 100%. Keep the objectives on dry terrain and test that a driver can reach them. Coin Rush pickups count only toward the run score.

## Saving and reopening

- **Save** writes the current Arcade track to this device, then sends a playable revision to the private Studio library. Further saves update that draft. Incomplete drafts and failed uploads stay on the device. Fix any issues or reconnect and use **Save** again. Older local levels stay local until explicitly saved.
- **Save As** makes an independent copy. On a regular track, choose **Point to point** to see the games. Keep the same game to copy its objectives or switch games to start with new objectives. A standard race copy uses ordinary track storage.
- **Route type** stays available in the editor menu for regular tracks. Mini-games keep a fixed route. Existing Arcade circuits still open, play and save as circuits. Making a new mini-game copy of a circuit uses its first and last road points as start and finish. Check the endpoints and checkpoints before publishing. If the new route would break a split, Save As explains the conflict and leaves the original open.
- **Open** shows ordinary tracks and working drafts. Publishing hides that saved revision from the default list the next time it opens, even after replacement or withdrawal. Use **More filters → Published** to reopen it. A new save puts the working copy back in the default list and leaves the live edition untouched. The editor shows all local drafts with a warning if it cannot check Studio. Older copies without a Studio key remain visible.
- The trash control removes a local copy after confirmation. Studio retains its copy. Clearing the browser or app data removes local drafts. Other devices do not receive them automatically.

The separate `wheeligans-playground` IndexedDB store uses the existing course codec and checks the previous generation inside the write transaction. Legacy levels receive a draft key on their first explicit update. The API accepts only newer generations or equivalent retries for the same owner and key. Publishing records the generation and changes the live catalog in one conditional batch. The editor queries the owner’s publication history only when opening the workshop with linked drafts.


## Deployment and rollback

Verify that the schedule-aware API is live before configuring a rotation in Pages. The two deployments can finish at different times. Roll back the dashboard first. Keep a schedule-aware API while the catalog contains any scheduled entries, including ones whose start time has passed. Before restoring an older API, cancel future entries using Studio, then verify the intended live editions have been persisted in the catalog's `live` array and `scheduled` is empty. The previous API only understands the stored live array. Reverting too early can revive an older edition or expose a future draft as published.

## Publishing and replacing a course

1. Test the course in the editor and choose **Save**. Check for the private Studio confirmation.
2. Sign in to the separate admin dashboard. Open **Live events → Arcade Studio**. Each game offers only matching drafts. Select one, check the preview and confirm **Publish**.
3. To override the live selection, save a new revision or choose another draft. Check **Replace course** and confirm. The previous version stops accepting scores, and the published version gets a new leaderboard. The other games are unaffected.
4. Open **Schedule** below the preview to choose a local start time and check its UTC equivalent. The server verifies and freezes that draft revision when you confirm. Future editor saves leave the scheduled copy intact. Each game supports up to 12 upcoming courses within 90 days, with a distinct start time for each course. Cancel a rotation from the upcoming list before it starts.
5. **Unpublish** removes one game from Home. With no live courses, the Arcade entry disappears on catalog refresh. The saved local copy and private Studio draft remain available. Unpublishing pauses the selected game's Daily Arcade and weekly Arcade Triathlon medals when players need that game. Any future rotation remains scheduled.

Studio checks the expected live revision and catalog version. If a second admin window changes the lineup first, refresh and confirm again. An available draft stays selected across refreshes and when reopening Studio in the same session.

At its start time, each rotation takes over from that game's previous edition and opens a fresh leaderboard. Scores stay with their original editions. Discovery reads current course names and revisions on Home. A response can give a refresh deadline for the next rotation, so a visible Home refreshes at that boundary without polling the catalog. Course, leaderboard and score requests check the active revision on the server. A run already underway may finish locally. The server accepts its score only while that edition is live.

On a normal opening, `GET /trackforge/arcade?kind=…&revision=…&board=with-course` returns the validated course and leaderboard together. A leaderboard failure returns a null board so players can still drive. An owner's validated top-ten entry supplies their best score. Other owners get a separate personal-best lookup. Course-only and `board=1` reads remain available. Deploy the API before the client and roll the client back first.

## Verified scores

Each verified Arcade submission also checks the [daily and weekly medal targets](quests.md#drift-and-arcade), including scores below the personal best. The server uses the submission time and course revision. A retry from an earlier UTC day may update the leaderboard but skips current quest credit. The Arcade proof still contains only the existing driving data.

Choose any car in Arcade. The five bars on each car show its saved Race tuning. **Tune** opens that car in the Garage and **Appearance** opens its paint and skins. Back returns to the same game and selected car. The run uses the saved Race setup. Drift has its own four settings. Each course revision has one leaderboard across all cars. Each personal best records the driver, car and exact stat allocation or Stock. A slower retry leaves the original setup intact. Editor previews use the driver's car and tuning. Pause freezes the run. Restart discards the input recording. Automatic recovery still follows the car rules. Manual recovery is disabled during ranked Arcade attempts.

| Game | Eligible run | Rank order |
| --- | --- | --- |
| Time Bomb | Finish before the deadline | Lowest finish time |
| Coin Rush | Collect at least one coin, then finish or reach the time limit | Most distinct coins, then earliest final pickup |
| Precision Jump | First ramp landing within the target | Nearest to center, then fastest landing |

The game sends the course kind, publication revision and a bounded control recording with its car and optional Garage allocation. The API authenticates the player, loads that immutable course, replays the inputs in an isolated worker and computes the score. The verifier checks the car, tuning revision and point budget before deriving vehicle physics. The submitted body cannot supply a track, physics overrides, score or player identity. The recording is transient. Each return to Arcade owns one verification request across UI refreshes. Replay, game switching and Back wait for it to settle. The accepted response already contains the current standings, so the game skips a separate leaderboard read. Only a failed request can be retried. Guests, editor previews, abandoned runs and runs without a qualifying proof bypass submission. Previous boards remain isolated by publication revision. Account removal includes Arcade records.

### Compatibility

Deploy the API before the client. New Coin Rush recordings use Arcade proof version 4. The last simulation step counts pickups strictly before the deadline. On authored point-to-point tracks, crossing the finish with a coin ends collection at the line, including a first pickup on the stripe. Crossing empty leaves the run live. Temporary starting strips and circuits have no finish stripe. The last pickup still breaks ties. Only successful Arcade runs play the victory cue.

Versions 1–3 retain their original end-of-step timeout. Version 3 checks the finish stripe on authored point-to-point tracks. Versions 1 and 2 continue past the stripe. Keep these verifiers available for recorded runs and roll back the client first if necessary.

Version 2 Arcade proofs include the build and support reversing. Version 1 proofs retain stock Blue and the original brake behavior on courses with legacy clocks. Existing levels keep their uniform checkpoint grants or 60-second defaults. Regular race proofs and physics versions are unchanged. No old board entries need migration. Before rolling back the API, withdraw courses using new clocks or resized objectives and restore the previous client.

## Execution boundaries

- Starting a game imports the launch code, which uses the editor test-drive checks, selected car and tuning. Attempts use the existing practice-only lifecycle. They produce no race records, ghosts, replay submissions, rewards or currency.
- The session binds one step at startup. Ordinary sessions keep their existing step function. Only mini-games wrap the deterministic race step. The wrapper consumes simulation events and elapsed time, independent of the rendering frame rate. Free driving ignores checkpoint order and missed gates while retaining vehicle physics and water recovery. Coin Rush checks the physical finish stripe under the version and course rules above.
- The scene loads the objective renderer only for games that use it. Coins share one graphics object. Collection changes trigger a redraw and scene shutdown removes the listener. Time Bomb reuses the standard checkpoint renderer. Only an expired fuse plays the scene-owned blast at the final car position. Its particles and shader run after the last simulation tick. Reduced motion removes camera shake and flying fragments. The objective HUD and map belong to the active preview.
- Keep the shared race tick, normal scene update and regular HUD update free of game lookups, event scans and per-frame branches. Keep rules outside the track format, physics version and competitive replay contracts.

## Adding a game

1. Add a discriminated rules variant in `src/domain/playground/model.ts`. Supply the matching starter, validation and objective positions in `levels.ts`. The starter catalog is keyed by game kind.
2. Implement a policy in `run.ts` and register it in `playgroundPolicy`. Choose timed route or free driving. Use the provided before/after player state and events. Leave pause, retry, exit and session ownership to the shared runner.
3. Add draft defaults in `src/domain/editor/arcadeObjectives.ts` and required course checks in `prepare.ts`. Add a corresponding entry to `src/ui/playground/catalog.ts`. The game picker is generated from the catalog.
4. Extend the game-specific controls, map, counter, result and objective renderer where needed. Share drawing primitives with the editor and keep the session renderer lazy.
5. Register the publication kind in `src/domain/playground/arcade.ts`. Define proof eligibility, the server scorer and rank ordering, the course instructions and score format. Studio slots and the live picker follow the catalog.
6. Cover timing boundaries, recovery, restart, course validation and practice-only isolation. Run the focused suites below and preview the `editor-new-track` and `arcade` menus in portrait and landscape. Verify a normal race after exiting.

```sh
npx vitest run tests/domain/playgroundRun.test.ts tests/application/playgroundPreparation.test.ts tests/application/editorTestDrive.test.ts tests/ui/playground.test.ts tests/phaser/landingCamera.test.ts tests/ui/landingScore.test.ts tests/infrastructure/indexedDbPlaygroundStore.test.ts tests/application/arcadeManualRecovery.test.ts tests/application/arcadeVerification.test.ts tests/application/arcadeClient.test.ts tests/ui/arcade.test.ts
npm --prefix apps/api run build
(cd apps/api && npx vitest run tests/arcade)
```
