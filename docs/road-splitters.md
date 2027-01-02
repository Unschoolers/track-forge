# Paired road splitters

## Building a bypass

Choose **Split** and drag from an existing road. You can also tap to place the orange handle first. Draw in either direction; the editor writes the pair in the main road's authored order. Leave enough room between the roads for a car to choose either one. The dashed line is a draft. Lift in open space and continue drawing from its tip, or tap **Cancel** to discard it. A mint check marks a possible return. Release to validate the whole curve and join the roads.

Use **Select** to move a gold point or slide a junction along the original road. In **Split**, tap either junction and choose **Remove split** to remove the second road. If a new split bypasses a checkpoint, the editor moves only the bypassed markers onto the first available safe common stretch after the merge in the current driving direction. If there is no legal room, the draft stays uncommitted and the editor explains why. Undo and redo treat the new road and relocated checkpoints as one operation. Save, export and racing use completed pairs only.

## Geometry and limits

The main road retains its authored order. Each pair has a stable ID, entry and exit references to retained main-road sections, and interior controls for its second road. An anchor fraction measures sampled arc length within a section. The endpoints follow the original curve. On a reversed circuit the driver meets the saved exit first. The persisted record stays in authored order.

A track supports up to eight independent pairs and 2,000 controls in total. Keep each completed interval at ground level, clear of the start, finish and checkpoints, and within one continuous range of authored samples. Existing tracks are not rewritten on load; automatic checkpoint relocation only happens when committing a new split. A pair cannot straddle sample zero. No nested pairs, crossing alternate roads, or merges onto another alternate. Geometry and validation budget both arms. An invalid pair rejects the edit.

## Race and replay

The shared simulation resolves steering from swept motion at the fork. It delays commitment while the two roads overlap. Once committed, a car uses local road contact, surfaces, steering guidance and recovery until it crosses a legal end. The alternate's physical length governs driving. Standings use its fraction of the original interval. A merge grants no lap or checkpoint credit. Nearby rounds both local and remote progress to Float32 for ranking.

At the fork, the simulation compares the full junction window on both roads. A steep detour can cross the decision line several samples before its point of separation. After commitment, the usual four-sample contact search stays local. When a player leaves that window, the existing spatial index can restore contact only on the chosen road. Both arm indexes prepare during loading. A distant endpoint alone cannot grant a rejoin, and a car still needs a legal merge and all common timing gates.

This correction uses the normal verifier build digest. Keep older verifiers pinned to their Cup sessions. Replay inputs, exported layouts, ghost frames and saved courses keep their existing formats. A rollback restores the previous verifier for new sessions and retains the artifacts required by outstanding tickets.

The editor, racing renderer, minimap, flyover and catalog consume the same compiled arms. Road strips and direction marks are built with static road geometry. No route combinations are enumerated. Split controls and links participate in course identity. Visual paint is excluded.

Split exports use version 7, or 8 for a signed original. Stored split layouts use a versioned roadLayout object to keep older readers from opening a partial course. Ordinary exports and frozen courses retain their original layout. The verifier bundle changes with this feature. Existing Cup sessions must continue using their pinned verifier.

## Regression checks

Run the splitter input, geometry, race, timing gate, minimap and ribbon suites. Build the API before running its packaged publication and verifier suites. The straight stage fixture includes a recorded steering sequence for the detour. Compare its finish and ghost against the straight run. Use the lane checker on a saved split circuit in both directions and in solo and traffic modes. Confirm recovery counts as well as completion. A headless simulation benchmark cannot establish device frame rates.

## CPU regression checks

Ordinary courses skip the route index, split contact, branch planning and split recovery. The grid allocates route fields only for split courses. Each split path compiles directional tables once. Entries near a junction retain the original candidate order, including ties on a wrapped circuit. The movement step owns a fresh vehicle draft through vertical motion and road progress. Published snapshots remain immutable.

Run `tests/domain/raceOrdinaryPath.test.ts` and `tests/domain/splitSampleIndex.test.ts` alongside the race and replay suites. For timing comparisons, build each revision's verifier with `node apps/api/scripts/build-track-validator.mjs` and retain its `apps/api/dist/apps/api/src/race-verifier.mjs` separately. Compare the same solo inputs on the original course and with one or eight independent pairs. Include the alternate steering sequence in the packaged verification test. Warm each case, rotate execution order and compare complete replay results, including ghost frames, outside the timed section. Report medians across fresh processes. Keep AI lane tests and device frame pacing separate from verifier timings.
