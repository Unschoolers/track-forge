# Engineering guidelines

The north star is **clear behavior, a maintainable change surface, and predictable performance**—not maximizing abstraction, code reuse, or coverage numbers.

## Design rules

1. **Single responsibility:** a module owns one coherent reason to change. An orchestration class may coordinate but should delegate domain decisions. Do not split a stable 30-line function merely to satisfy a length heuristic.
2. **Open/closed:** use focused policies or data tables when adding a car, terrain or race variation would otherwise create repeated branches. Avoid prematurely building a plugin architecture for one case.
3. **Liskov:** adapters must honor their declared port, including failure, cleanup and ordering semantics. No `throw` or silent fallback in a variant that another variant never performs without documenting it.
4. **Interface segregation:** prefer narrow, consumer-oriented ports (storage, feedback, random, input) to a giant context/service object.
5. **Dependency inversion:** domain behavior must not require Phaser, Android, DOM, time or global randomness. Wire implementations in `main.ts`; prefer constructor parameters to globals.
6. **DRY means one source of truth, not avoiding every repeated line.** Share rules, algorithms, protocol constants, and scenario builders; tolerate a little repeated setup when it makes two tests or modules independently legible.
7. **KISS/YAGNI:** extend existing code where possible. Every new abstraction has a concrete user and a deletion path. Never invent a framework in response to a one-off need.

## TypeScript and module boundaries

- For authored non-test JavaScript and TypeScript, ESLint reports a **blocking error** above 80 nonblank, non-comment-only lines per authored non-test function. More than five parameters or three nested blocks is a repository-wide blocking error. Biome warnings also fail the lint gate. More than three nested callbacks and explicit TypeScript `any` annotations are blocking errors. The existing `verify:complexity` command reports warnings and errors separately, disables inline suppression, and fails on errors (including parsing failures) or an incomplete scan. Prefer cohesive extraction, early returns and narrow parameter objects rather than artificial wrappers or formatting tricks. Address warnings when improving the owning code; do not sacrifice clarity to satisfy a heuristic.
- Maximum file length is 1,000 physical lines per authored non-test JavaScript or TypeScript source file, including comments and blank lines. Test/spec files, test directories and vendored code are exempt from the file-length and new function-level guardrails; existing cyclomatic complexity checks and test execution remain mandatory. ESLint's `max-lines` rule is enforced by `npm run verify:complexity` in the same frontend and backend gates. Split oversized files by cohesive responsibility; do not compress formatting or suppress the rule to pass CI.

- Structural lint migration: Biome also enforces file length (1,000), function body length (80, skipping blank lines), parameters (5), nested callbacks (3) and nested blocks (3) on authored non-test JS/TS. The existing ESLint structural rules, exemptions and API-only checks remain authoritative until the replacement coverage and counting semantics are verified; do not remove them merely because the new rules produce zero findings. Biome's function body line counting differs from ESLint's complete function counting. Nested blocks is a nursery rule. Magic-number severity is unchanged.
- Maximum cyclomatic complexity is 20 per authored JavaScript or TypeScript function (ESLint classic scoring). `npm run verify:complexity` checks the repository; Frontend CI and `npm run verify` enforce the same limit. Backend CI also runs `npm run verify:complexity -- --api` before packaging, covering API code, shared domain code and shared application sources used by the backend. Fix violations at their behavioral owner without weakening tests or suppressing the rule. Vendored upstream Liquid Glass retains the previous complexity ceiling of 30 so the library can be updated without local metric-driven forks. Tests remain subject to the authored-code ceiling.

- Function length is blocking across authored non-test sources. Preserve the existing test and vendor exemptions. The API-only scan applies the same rule to its selected backend and shared sources.

- **No magic numbers:** use meaningful named constants for protocol statuses, limits, timing, units, physics and business thresholds. Reuse an existing constant only when it represents the same invariant; do not create a global bag of arbitrary numbers or name a literal `NUMBER_42`. ESLint `no-magic-numbers` reports authored non-test JS/TS repository-wide and is blocking in the cleaned scopes listed in `scripts/quality-style-rules.mjs`. Promote it globally after the remaining findings reach zero. The rule allows -1, 0 and 1, ordinary array indexes, named enum/readonly properties, numeric type literals and named configuration object data. Test fixture values and unmodified vendor code retain their existing exclusions. Keep default arguments and computed runtime values subject to the rule.
- **No ESLint directive comments:** inline `eslint-disable`, `eslint-enable`, `eslint-env` and `eslint` configuration comments are blocking errors in authored JavaScript and TypeScript, including tests. The checker continues to disable inline configuration independently. Correct the source rather than suppressing diagnostics. Ordinary explanatory comments, legal notices and invariant documentation remain permitted; vendor sources are unchanged.

- Respect strict `tsconfig.json`: `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noUnusedLocals`, and typed imports. Avoid `any`, non-null assertions, and `as` on untrusted input.
- Prefer readonly domain data, small discriminated unions and exhaustive switches. Name types by business meaning (`RaceOutcome`, `TrackValidationResult`) rather than transport details.
- Keep the source of each invariant singular: `domain/config.ts` / `vehiclePhysicsConfig.ts` for tuning, `trackCodec.ts` for format normalization, `raceWire.ts` for packet layout, `styles/tokens.css` for reusable color/style tokens.
- Cognitive complexity above 15 is reported by the Code quality workflow. Production API, domain, application, migrations, and all player and admin UI sources (`src/ui/**` and `apps/admin/**`) enforce the limit as an error. Remaining production scopes are advisory until cleaned. Scanner errors and incomplete scans still fail CI. Code duplication must remain strictly below 3%.
- Circular dependencies are forbidden in production JavaScript/TypeScript, including type-only cycles. The independent **Dependency graph** CI workflow runs Dependency Cruiser over `src`, `apps/api/src`, `apps/api/validation` and `apps/admin`, excluding test/spec and third-party vendor code. Keep shared contracts at their lowest appropriate owner; re-exporting a contract for compatibility is fine, but do not import it back through the dependent facade. To reproduce from the repository root: `npm ci`, `npm install --prefix qa/dependency-graph --package-lock=false`, then `qa/dependency-graph/node_modules/.bin/depcruise --config qa/dependency-graph/config.mjs --output-type err src apps/api/src apps/api/validation apps/admin`.
- Architecture boundaries are enforced by the same dependency graph gate: domain may import only domain code within the application, and application may import only application or domain code. Neither layer may import API or host adapters (including Phaser and Capacitor); domain may not import Node built-ins. Keep the existing architecture regression test and the graph scanner's positive/negative rule fixtures. Shared contracts belong at their lowest independent owner, not in a renderer or infrastructure facade.
- Separate calculations from side effects. Derive state first; dispatch/save/play sound as deliberate outer operations.
- Keep public functions small enough to reveal their contract; use helper extraction when it improves cohesion or isolates edge cases, not to conceal complexity.

- Once a Biome warning rule has been cleaned repository-wide, explicitly set it to `error` in `biome.json` to prevent regression. The `style/useTemplate` rule is blocking across authored JavaScript and TypeScript; prefer template literals for string interpolation and review coercion semantics when converting nonprimitive expressions. Keep unrelated advisory rules unchanged until their own cleanup is verified; do not suppress findings or weaken rule coverage. For incremental stylesheet cleanup, a scoped Biome override may promote the rule to an error for cleaned files; remove that override when the rule becomes an error globally. Preserve responsive, accessibility and Liquid Glass behavior when changing the cascade.

## Errors, data and safety

- **Never swallow errors to make CI or user-facing failures disappear.** Boundary code may catch malformed input only to return an explicit invalid result or safely skip a *documented* legacy record; include a diagnostic where appropriate.
- Parse external JSON as `unknown`; validate type, range, sizes and referential consistency before creating costly paths, textures or allocations.
- Persist through repositories and the codec; do not write storage keys ad hoc in UI/Phaser.
- Make failed save/import/export, unsupported native capability and disconnected nearby peer observable and recoverable. Do not report success before an operation finishes.
- Keep diagnostics helpful but bounded. Do not log private track payloads or player-identifying data in routine telemetry.
- Protocol and storage migrations need explicit backwards-compatibility cases and safe rejection paths.
- Treat timing, packet sequence and native callbacks as untrusted: tests should cover duplicate, stale, out-of-order and late events.

## Gameplay, editor and graphics

- Prefer stable, deterministic domain calculations. Keep the 60 Hz physics contract independent of draw FPS and QA speedup.
- AI balancing is a behavioral problem: measure distance/progress, time, recovery and lane safety across cars, difficulties, reverse routes and varied track shapes. A selected course may be a **calibration fixture**, but must never be a production condition: no `track.name`, `track.id`, course-identity hash or fixed segment-number branches deciding driving behavior. Do not tune only to a screenshot or track. See [architecture invariants](architecture.md#shared-invariants-to-protect).
- Car control and effects must preserve simultaneous touch gestures and cancel/release behavior. Validate both auto-accelerate and manual pedal controls.
- Editor tools should provide feedback, stable camera behavior, reversible gestures, and no surprising mutations. Reject invalid geometry rather than silently repairing creator intent.
- Use change-aware rendering and cached geometry, bounded caches, culling and explicit teardown. Do not allocate large meshes, rescan complete paths or regenerate stable textures every frame.
- Prefer existing presentation components and CSS tokens over per-dialog copies. Keep labels visible, touch targets generous, focus states clear, and safe-area constraints respected.
- Ensure visuals are aligned with physics (e.g. bridge transitions, height, shadows, landing feedback); rendering must not invent physics or vice versa.

## Performance and build discipline

- Profile before optimizing. Capture a repeatable baseline with the same track, lighting, car, input, platform and warm/cold setup; compare p50/p95/p99 when meaningful. Follow [race-performance.md](race-performance.md).
- Separate **runtime performance**, **test runtime**, **web build**, and **Android compile**. Optimizing one must not regress another.
- Prefer preventing redundant work (cache invalidation, targeted suites, no duplicate startup) before adding concurrency or reducing assertions.
- Never weaken correctness gates for a faster CI screenshot. Do not bake host-specific timing/FPS thresholds into flaky CI assertions.
- Avoid unconditional heavy browser tests for a contract a cheap component test can prove.

## Review questions

Before approving code, ask: Is there only one behavioral authority? Are invalid data and lifecycle edges handled? Is the implementation simpler than the change it replaces? Are its tests about player-visible contracts? Is the expensive work bounded? Does the PR describe risk and rollback?

For test-specific decisions use [testing-guidelines.md](testing-guidelines.md); for delivery checks use [change-workflow.md](change-workflow.md).
