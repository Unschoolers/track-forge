# Testing guidelines — value over volume

**Goal:** detect consequential regressions with high-signal tests while keeping feedback fast and maintenance reasonable. **Unit tests > integration tests > UI/browser tests**, both as the default choice for a new regression and as the relative share of the suite. Hundreds or thousands of inexpensive, independently valuable unit tests are welcome. Do not chase a smaller test count or a coverage percentage.

## Keep/add a test only when it has a job

Before keeping or writing a test, answer:

1. **Contract:** What observable gameplay, editor, storage, UI or protocol behavior must hold?
2. **Regression:** What plausible code defect would break it? Include an actual past bug when possible.
3. **Oracle:** Would the test fail on that defect? Does it check a meaningful output/invariant, not just that a function exists?
4. **Uniqueness:** Is the same regression caught better by a faster or more direct test?
5. **Cost:** Is its execution/setup/flakiness proportionate to the risk?

If the answer is unclear, improve the assertion, or consolidate/remove the test only after checking that its distinct regression remains protected. A high-value test may be long or slow; justify why.

## Testing proportions and cost

**Target shape (guideline, not quota): roughly 80% unit/component contracts, 15% integration/scenario tests, and 5% UI/end-to-end smoke tests.** Actual proportions follow risk and capability boundaries; do not delete a useful integration or browser test to hit the ratio.

- **Unit tests (largest share):** small, deterministic domain functions, application state transitions, validation, codecs, policies, UI/Phaser components via narrow fakes. Cheap enough to run frequently and in large numbers. Hundreds+ are fine, provided each distinct test checks meaningful behavior or an edge.
- **Integration tests (smaller share):** several real modules collaborating, e.g. race session + engine + storage, export/import migrations, seeded AI runs on representative tracks. Assert outcomes across boundaries; avoid repeatedly recreating the same expensive world.
- **UI/browser tests (smallest share):** a handful of true user-journey checks for native touch concurrency, canvas interactions, load/scene transitions, visual layering, focus, and production startup. Prefer component-level DOM tests for ordinary labels, buttons, and state wiring.

The levels describe **scope**, not just folders: `tests/ui` can contain cheap component tests, while a full race simulation under `tests/domain` may be an integration test. Track **wall-clock runtime and flakiness** separately from test count. Unit tests are very cheap, not literally free; pathological fixture setup or simulation loops can still dominate CI.

## Preferred test pyramid for this repo

| Level | Primary purpose | Current location |
| --- | --- | --- |
| Domain/contract | Deterministic race physics, gates, geometry, editing, normalization, scores | `tests/domain`, `tests/application` |
| Component/adapter | Phaser input/camera/rendering decisions, UI events and storage/native adapter contracts | `tests/phaser`, `tests/ui`, `tests/infrastructure` |
| Backend API | Unit and integration contracts organized by owning capability | `apps/api/tests` (mirrors `apps/api/src`) |
| Deterministic scenario | Realistic track/vehicle progress, reverse hairpins, recoveries, AI balance | `qa/lanes` and selected `tests/domain` |
| Browser touch smoke | Real multi-touch, focus, scene transitions, asset loading, presentation integration | `qa/browser` |
| Production/native smoke | Release loading, native API/signature/update/install boundaries | `qa/production`, Android tests, release verification |
| Device performance/feel | Android GPU, steering feel, haptics and real touch ergonomics | Manual/profiled device protocol |

**Prefer unit/component tests over integration tests, and integration tests over Playwright.** Use Playwright only for browser-level interactions impossible to prove at the narrower boundary, or one representative end-to-end journey. A browser test is not a replacement for failing fast on a domain invariant.

Keep API tests outside production `apps/api/src`, using matching capability folders under `apps/api/tests`. Run the API suite with `npm --prefix apps/api run verify` (builds the packaged verifier before tests), or `npm --prefix apps/api test -- account` for a focused source-only test selection. Do not place test helpers or fixtures in the production source tree.

## Separate vehicle feel from AI race balancing

Car-handling contracts (currently `carHandlingIdentity.test.ts` and `carSpeedIdentity.test.ts`) step an isolated, typed player vehicle through the real physics adapter and deterministic surface contexts. Their setup must not call `createRace` or `RaceSession`: those also initialize AI opponents, grid placement and difficulty, which are unrelated to braking, steering, grip and acceleration. Keep authored track fixture integrity assertions distinct from those vehicle outputs.

AI race-balance scenarios (currently `emileHardRace.test.ts` and `qa/lanes`) intentionally exercise a whole race: opponent behavior, seeds, difficulty ordering, finish times and recoveries. A car-physics regression should fail in the narrow car contract; race-balance tests should fail only when AI/race player-visible behavior changes. Preserve both sets of assertions; this separation is not permission to loosen a threshold or tune a car until an unrelated scenario turns green.

### AI race pace assertions

Keep the narrow handling/speed contracts independent of race balancing. For seeded
AI integration scenarios, assert results players notice: opponents finish,
do not loop or repeatedly recover, maintain a competitive field, and preserve
**Hard → Medium → Easy** race ordering with a meaningful gap. Express recorded
ghost comparisons relative to the ghost time, not fractional-second constants
specific to one tuning revision. Broad competitiveness floors are useful safety
rails, not a demand that every car finish within one percent of another.
Do not relax the recovery/error limits or skip a failing race to make CI green.

## Build tests around risk and edges

Each feature should cover a happy path **plus the edges that would matter if broken**. Representative edge families:

- **Track geometry:** closed/open routes, reverse, diagonal checkpoint crossing, overlapping road elevations, first/last segment, short/long paths, imported degenerate coordinates.
- **Terrain/ramps:** support transitions without phantom jumps, landing/contact, elevated roads over water, hills, steep approaches, water recovery.
- **AI:** independent rival catch-up by actual progress gap, no boost when close/ahead, speed and grip differences between cars, difficulty ordering, reverse hairpins, no loop/timeout/recovery storm.
- **Editor:** undo/redo of full gesture, cancellation while two-finger panning, invalid placement rejected with feedback, camera preservation, large-track incremental redraw.
- **Multiplayer:** invalid/stale/duplicate packets, peer disconnect mid-stage, all slots and identity, packet bounds, race countdown synchronization, late callbacks.
- **Persistence/update:** malformed and legacy tracks, export/import roundtrip, migration idempotency, failed storage writes, APK version/signing compatibility.
- **Lifecycle:** pause/resume/quit, background/foreground, cleanup on mode switch, repeat races without leaked listeners or inputs.

Do **not** blindly cartesian-product every car/track/difficulty/mode. Choose representative equivalence classes, targeted boundary cases, and a small, documented integration matrix.

## Design and reuse

- Name a test for the behavior it proves: “reverse hairpin finishes without path jump,” not “calls runLaneCheck.”
- Build reusable **valid** fixtures in `tests/fixtures`, then override only inputs relevant to the case. Use real track JSON for reproduction cases, small synthetic tracks for isolated properties.
- Use deterministic fake clock, seeded or injected random source, and fixed-step simulation when appropriate. Timeouts and sleeps are not correctness oracles.
- Parameterize genuinely different cases when the contract is identical; keep distinct tests when their failure diagnosis or contracts differ.
- Assert final outcomes and invariants. Avoid mirroring every intermediate private state, implementation call counts, snapshots of enormous DOM trees, or arbitrary tunable constants. Exact protocol bytes are an exception where encoding is the public contract.
- For every scenario requiring a helper, ask if it is shared **behavioral setup** or just duplicated trivial syntax. Extract the former; don't over-abstract the latter.
- Be careful with `requireFixture`: an invalid fixture should fail loudly, not be silently replaced with a fallback.
- No global mutable setup shared across tests. Clean up subscriptions, touch contacts, storage, Phaser objects and fake timers.

### Cross-mode contracts

For a feature shared across game modes, exercise each real entry path and reuse the assertion at the point where the feature takes effect. Include a non-default input in restricted modes so the test can detect a setting leaking through.

The [Garage rules](player-car-tuning.md#current-tuning-rules-by-mode) are the first example. Use `expectRaceTuning` or `expectDriftTuning` from `tests/fixtures/garageTuningContract.ts` with a live session snapshot. Supply the expected car and build from the test scenario. Deriving them from the resulting session would hide a wrong selection.

When adding a mode, update the applicable typed cases in `garageTuningModes.test.ts`, `cupTrainingFlow.test.ts` and `driftGarageModal.test.ts`. Arcade iterates the published game kinds. Keep multiplayer, retry and ticket assertions beside the fixtures that exercise those flows.

### Shared scenarios

- In `tests/fixtures`, use `scenarioNearby` for individual room transitions and `scenarioRaceSession` for a real session. Stop before the transition under test. Keep the injected clock and unusual input sequences visible in the case.
- Use `visualAppSnapshot` and `tests/ui/uiRuntime.ts` for screen state and ports. Use `visualEditorInput` when a gesture needs a real reducer. Supply only the canvas methods the case should see.
- In `apps/api/tests`, `httpScenario` builds Azure requests and a fresh log context. Construct a new request for each body read. Keep authorization, expected queries, partition boundaries and proof assertions in the suite.

Example of a strong, narrow contract:

```ts
it('rejects malformed nearby pose packets', () => {
  expect(decodePose(new Uint8Array([Packet.Pose]))).toBeNull()
})
```

This is better than a browser race proving merely that a nearby UI opened. Add valid roundtrip and out-of-order cases separately only when they protect different failure modes.

## Consolidation and deletion rules

1. Inventory current tests by **feature contract and scope** (unit / integration / UI), not filename. Mark each **unique**, **overlapping**, **implementation-coupled**, **flaky**, or **obsolete**.
2. Preserve numerous cheap unit tests when their cases are independently useful. Map each proposed deletion to the remaining assertion that catches the same regression. **Never delete a unique edge case just to improve totals.**
3. Prioritize consolidating expensive integration/browser setups over shaving tiny unit tests. Combine overlapping setup/simulations, use focused matrix cases and keep readable assertions. One giant “does everything” test has poor diagnostics and should not replace several distinct behaviors.
4. Remove tests of internal tuning values only if the meaningful boundary behavior is covered elsewhere. Config validation can be valuable when it prevents a real build/runtime failure.
5. Record what was removed, why, what now protects it, and before/after duration. Keep changes isolated from production refactors where possible.
6. Introduce a deliberate defect (or mutation) for risky consolidated cases when feasible; if no test fails, its oracle is too weak.

## Running and interpreting checks

```sh
npm test -- tests/domain/aiCatchUp.test.ts
npm test
npm run typecheck
npm run lint
npm run build
npm run verify
npm run qa:mobile
npm run qa:mobile:production
npm run qa:lanes
```

Use narrow `vitest run` first, then relevant suite(s). Browser and lane suites are specialized, not all part of `npm test`. Native Android checks run in the native CI job when required (see `.github/workflows/build.yml`). A pass in Chromium does not establish Android GPU performance or real-world steering feel.

If a check fails, reproduce, diagnose, and fix its **cause**. Never use `skip`, raise thresholds, silently catch errors, or weaken an assertion solely to turn CI green. If a test is flaky, preserve evidence, isolate the nondeterminism, and explain the replacement oracle before removal.

### Browser action timeout

Playwright locator actions (including clicks) and navigation default to 15 seconds in both development and production browser QA. A missing locator must fail within the action budget, even in a longer scenario. Use Playwright's native 30-second full-test and 5-second assertion defaults. Explicit longer scenario budgets are allowed for measured gameplay journeys that exceed the default; locator actions remain capped at 15 seconds. Vitest, Node QA, and server startup budgets remain independent and unchanged. Fix stale locators rather than extending action timeouts to hide regressions.

### Vitest worker isolation

**Experimental branch only:** `experiment/vitest-no-isolation` intentionally disables file isolation in both Vitest configurations to expose shared-state failures and measure runtime. The existing policy below remains the production baseline until the experiment is validated. Do not merge while tests fail; preserve assertions, worker counts and timeouts.

The no-isolation experiment initially failed 10 frontend tests in 2 files (45.55s) and 227 API tests in 53 files (3.18s). Reused workers cached transitive imports with earlier files' module mocks, causing wrong race physics, export serialization, Cosmos bindings and route registrations. Both packages now reset the evaluated module cache before each test file via a package-local setup file. This retains worker reuse without retaining stale module dependencies. Tests must still restore mutable globals, environment variables, timers and other side effects. Validate the complete suites and alternate file orders; compare passing run durations against process-isolated baselines before promoting the experiment.

Keep the fast suite on Vitest's default process-isolated pool, with four workers in CI. The dedicated AI matrix remains separate. Do not globally disable isolation: UI, storage and adapter tests rely on independent mocks, DOM state and module state.

The vmForks experiment (Frontend run 47741932322) took 76.66 seconds and timed out the player sensitivity matrix at its unchanged 5-second limit; the complete sensitivity test file took 12.87 seconds. Process-isolated baselines (runs 47739225218 and 47740921727) completed the fast suite in 50.21 and 49.93 seconds, with the sensitivity file taking 1.70 and 1.62 seconds. These are observed CI samples, not a controlled benchmark. Retain the proven pool rather than raising timeouts or reducing coverage. The two-shard Chromium change is independent.

## PR proof for a test refactor

Include: affected contracts; removed/consolidated tests and preserved edge cases; exact commands and results; suite runtime comparison (same machine/runner); and remaining verification gaps. The unit of success is **regressions caught per maintenance minute and CI minute**, not a smaller green number. A refactor that retains or grows the unit suite while reducing expensive browser/integration runs can be an improvement.

### Touch regression placement

Use one real Chromium CDP steering/brake scenario and one editor pinch/pan journey to verify native hit-testing, touch dispatch and capture. Do not multiply complete race boots by steering side or finger order: `raceCanvasSteering.test.ts` runs all four combinations through the real pointer bindings in jsdom, including off-target brake release, reversal, regrab and final release. Separate existing tests cover capture loss and coalesced moves. Additional browser cases must demonstrate a distinct browser-only failure. Required functional smoke tests must not wait for arbitrary frame counts to collect performance telemetry; use the opt-in race-performance recorder instead. The custom HUD browser smoke retains real drag, save and race-resume minimap geometry; a fresh HUD component remount through the real BrowserPreferencesRepository and localStorage protects persisted position and clearance. `uiHost.test.ts` independently verifies the remembered Race Again navigation and setup.

### Redundant browser journeys (CI consolidation)

Retain real native audio start/foreground playback and one race/pause audio journey. The four environment choices and restored final Cup soundtrack are tested at the pure `selectSoundtrack` boundary, with fade/playhead/foreground behavior in `musicPlayer.test.ts`. Remove repeated full-browser Cup resume/completion paths: `appController.test.ts` exercises the real BrowserCupRepository checkpoint across controller instances and finalization; keep curated grid introduction and short-viewport scrolling. Remove repeated Ghost availability/normal-vs-solo mode journeys: `ghostRaceSetup.test.ts` and `arcadeGhostRace.test.ts` own those contracts. Keep the creator ghost import/export journey because real browser file handling is distinct. No browser test may be removed solely because it is slow.

Shop Studio's schedule boundaries, exact base/sale prices, draft rate editing, publish enablement and read-only requests run in `shopSchedule.test.ts` with mocked artwork and HTTP. A short browser smoke still uses the real admin entry, Google challenge fixture, artwork, native date input, responsive scrolling and network isolation. The four-shot visual walkthrough remains runnable outside CI with `npm run qa:mobile -- --grep @shop-visual`.

### Editor and renderer smoke consolidation

Keep the reverse ramp GPU pixel smoke (both directions remain covered by `rampDriving.test.ts` and `rampVehicleRendering.test.ts`), real Rally fit and pinch-over-controls checks, and actual terrain/road pixels at extreme zoom. The oversized panned-fit math is exercised directly in `editorCamera.test.ts`. Terrain brush event handling and undo are covered by `editorInput.test.ts` and `terrainEditorUi.test.ts`; persistence of both levels is verified in the real IndexedDB migration/reload test and the signed export and Nearby roundtrip tests. The mocked navigator share journey is redundant with `trackShare.test.ts`, `modalFlows.test.ts` and the actual browser download/import journeys. Retain actual viewport/layout regressions and real browser file handling.

### Coverage measurement (diagnostic)

The separate **Frontend coverage** workflow runs only on explicit dispatch. It installs the V8 provider at the exact installed Vitest version in the isolated runner (no change to the product lockfile), runs `test:fast` once, and publishes line, branch, function and statement coverage for `src/**/*.ts` in the Actions summary plus an HTML report. It records elapsed test time for comparison with the ordinary verify job. Coverage excludes the dedicated AI matrix, Playwright, backend and native code; it is not a whole-product coverage percentage. There is no coverage threshold and no extra work in required PR CI. Establish the overhead before considering an automatic cadence. Coverage percentages are diagnostic, not a reason to write low-value tests.

### Test quality audit (diagnostic)

Run `npm ci` then `npm run test:audit:install` to install the pinned optional
audit tools into `qa/test-audit/node_modules`, without changing the product
compiler, root node_modules or dependency lock. SonarJS and Stryker 10.1.1
still need the classic TypeScript API (Stryker #6111); the isolated tool
package pins TypeScript 6.0.3 while the game stays on TypeScript 7. The
runner uses the project's Vitest installation. These tools are not part of
required CI or the game bundle.

- `npm run test:smells`: scan tracked frontend and API Vitest test/spec files
  with Vitest ESLint and SonarJS rules. Reports counts by rule, files and
  source locations in `qa/results/test-audit/smells.json` and a console summary.
  No autofix or automatic test deletion. Parser/configuration failures are
  errors, not a zero-smell report.
- `npm run test:mutation`: run a small StrykerJS mutation study of
  `src/domain/race/ai/catchUp.ts` against `tests/domain/aiCatchUp.test.ts`.
  Set both `MUTATION_SOURCE` (one tracked production TS file under src/)
  and `MUTATION_TEST` (one tracked frontend Vitest test under tests/) to
  select another contract. Stryker 10.1.1 includes the Vitest 5 runner fix
  (#6214). The dedicated Vitest config scopes the selected file without
  Stryker's testFiles filter (static mutant issue #6144). Per-test coverage
  and disableBail capture all tests killing each mutant. The report check
  rejects covered survivors that ran zero tests and tool errors; the default
  pilot must demonstrate a killed mutant with per-test attribution.
  Debug logging is avoided due to upstream issue #6272.
  JSON and HTML reports are under `qa/results/test-audit/`.
- The **Test quality audit** Actions workflow publishes these reports on
  demand. Its tooling-change PR trigger validates the diagnostic harness.
  Normal feature PRs do not run these expensive studies.

Use the smell counts to rank candidates, not as the count of useless tests.
A test with many assertions, a repeated fixture string, or a guarded
assertion may still protect a real regression. A surviving mutant identifies
a weak or uncovered production behavior, not necessarily a redundant test.
For deletion, compare killed mutant identities before/after with the same
source and scope, preserve unique regression assertions and document the
difference. Do not mistake equivalent mutants, timeouts or tool failures
for evidence of redundancy. No mutation score threshold is a required
release gate. The installed tool versions are pinned; transitive audit
dependencies are resolved on installation separately from the product lock.

### Phase 1: mutation baseline campaign

Use the **Mutation baseline** diagnostic workflow. Wave 0 mutates six small
representative modules in parallel (UI, application, Phaser, domain/AI,
storage and API). Each frontend scope runs against the complete fast Vitest
suite; API scopes run against the API Vitest suite. The separate AI matrix,
browser tests, native tests and cross-suite shared-source coverage are not
included in mutant attribution. The timing jobs independently measure the
unchanged frontend fast suite, full AI matrix and API suite using their
existing commands and worker settings. API timing and mutation jobs build the
packaged verifier before running tests. Packaged integration tests execute the
unmutated generated output, so their source-mutant detection is not measured;
retain those contracts pending a dedicated packaged-code study. API timing
excludes build time. These are runner-specific timings,
not wall time summed across parallel jobs.

The manifest inventories every tracked production TypeScript module under
src/, apps/api/src/ and apps/admin/src/ (excluding declarations, tests and
vendor code), assigns six bounded scopes per wave, and records the commit.
Dispatch successive wave numbers against the same revision; the remaining
scopes contain up to five modules and approximately 12 KB of source, with
large files alone. Every wave has an explicit time budget; failure or an
empty mutant result is not a clean baseline. Save the manifest and raw
reports. Do not merge baselines across differing source revisions or scopes.

The aggregate job combines available shard reports and timings into a single
aggregate.json, checks each scope against the manifest, and fails visibly if
any expected report is missing. Each successful shard publishes mutant identities (file, location, operator,
replacement), statuses and per-test kill/coverage observations. A test with
a unique kill in a scope must be retained unless a replacement catches that
mutant. Shared-only kills are candidates for review, not independent proof
that every such test can be removed. No observed kills may mean uncovered
code, a contract outside the selected mutations, or an equivalent mutant.
Static/unattributed kills, timeouts and excluded suites remain uncertain.
Preserve non-mutatable contracts (including CSS, architecture, native and
external behavior). Compare the same mutant identities before/after removal;
do not use an aggregate score or smell count as the deletion rule.

Wave 0 is the first sample, not a global mutation score. Phase 1 is complete
only when the selected scope manifest and all intended reports are reviewed;
any excluded or failed scope must be accounted for. No tests are removed in
this phase.
