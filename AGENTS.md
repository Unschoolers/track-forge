# Track Forge agent instructions

Before changing code, read [docs/README.md](docs/README.md), [docs/engineering-guidelines.md](docs/engineering-guidelines.md), and the relevant specialized documents.

- Prefer the smallest independently reviewable vertical slice. Respect `domain → application → adapters` responsibilities; do not add new reverse dependencies.
- Keep TypeScript strict. Preserve track format migrations, saved data, gameplay determinism, and native compatibility.
- Prefer a broad base of cheap, focused unit tests, a smaller integration/scenario layer, and a minimal UI/browser smoke layer. Hundreds of meaningful unit tests are encouraged; don't reduce counts for appearances. Follow [docs/testing-guidelines.md](docs/testing-guidelines.md).
- For test cleanup, run `npm run test:smells` after `npm run test:audit:install` and use scoped `npm run test:mutation` before/after risky deletions. Treat findings as candidates, not proof of uselessness; preserve unique contracts and compare killed mutant identities.
- Use an explicit plan and review for risky or multi-module changes; see [docs/change-workflow.md](docs/change-workflow.md).
- **Mandatory dependency-impact review before editing:** search for the changed file paths, exported symbols, script names and other affected contracts across production consumers, tests, configuration and documentation. Read the relevant implementations and existing assertions, not just filenames. For CI/build/package-script changes, explicitly review the corresponding workflow contract tests (including `tests/config/androidWorkflow.test.ts` for Frontend workflow changes) and their callers. Record the affected contracts, test paths and targeted verification in the PR; for remote-only work, report any checks not executed. Follow [the dependency-impact review](docs/change-workflow.md#mandatory-dependency-impact-review).
- Before pushing authored code, run `npm run verify:standards -- <base-ref>` in a verified checkout, followed by the affected component/unit tests. This collects frontend/API type errors, Biome (including CSS descending specificity), cyclomatic/cognitive complexity, nested callbacks and the material/seasonal boundaries. Read the complete failure report; do not fix only the first failure. When working through remote-only tooling without an executable checkout, report the gate as unrun, push a draft or keep the PR open, and review the same checks in CI before marking it ready. See [the preflight contract](docs/change-workflow.md#mandatory-standards-preflight).
- Run the narrowest relevant checks first, then required gates. Do not change expectations, skip a failing test, or silence an error just to make CI green.
- Include before/after evidence for performance work; do not equate a lower test count with higher quality.
- Use the guarded visual QA CLIs and one default Chromium capture worker on shared hosts. Prefer a verified shared clone/worktrees and matching read-only dependency installs; do not duplicate them in RAM-backed `/tmp`, run heavy compiler/build jobs beside captures, or delete another task’s scratch files. A failed resource preflight is a blocker to free capacity or use CI, not a reason to retry blindly. See [shared-host visual QA admission](docs/gameplay-qa.md#shared-host-visual-qa-admission).
- Subagents may work in parallel only on separate files/branches with clear ownership. The integrator reviews and tests each slice before merging.

## Mandatory mobile-first contract

Track Forge is a mobile-first game. Phones and touch input are the primary design and implementation targets; desktop support must not dictate the mobile experience.

- Design and review phone layouts first, including 320px-wide portrait and short landscape, safe areas, readable text, and generously sized touch targets.
- Every essential interaction must work with taps or touch gestures. Never require hover, mouse-only input, or keyboard focus to discover, preview, or activate functionality. Desktop shortcuts may enhance, not replace, touch behavior.
- Keep mobile rendering, memory, battery use, and input responsiveness within the existing performance budget. Avoid unnecessary continuous animations and expensive visual effects.
- Use focused component tests for touch-accessible behavior and regressions. Review affected screens in portrait and landscape on mobile; record actual verification and any device-testing gaps in the PR.
- Preserve desktop compatibility and accessibility without compromising mobile usability. Follow the shared [menu design system](docs/menu-design-system.md).

## Mandatory UI material contract

- Read [docs/menu-design-system.md](docs/menu-design-system.md) before any UI change. LiquidGlass.dev is the default, not an optional decoration.
- Use `createModalFrame` / `createMenuLayout`, `button`, and `createUiSurface` for visual panels and groups. The shared adapter automatically supplies optical glass. Screen CSS owns layout, not a second optical implementation.
- Explicitly classify non-optical surfaces as artwork, live gameplay, or dense content; explain the exception in the PR. Low quality and accessibility fallback remain mandatory. Never sample the racing canvas or nest lenses.
- Run `npm run verify:ui -- origin/main` and the relevant component tests. Never bypass or weaken the material gate. For a UI PR, include the affected screens and visual verification status.

## Seasonal feature release contract

Every new seasonal reward, car/skin, card tier, or event mechanic must implement the typed SeasonalFeature contract and exhaustive registry/preview adapters before release. Production and Content Studio reuse authoritative registered definitions wherever applicable. All card/avatar reveals must use RewardReveal and createRewardReveal with the reward's actual rarity. Never add direct grant paths or a duplicate reveal animation. Add meaningful preview and isolation tests; no preview may write real progression, records or rewards. Follow [docs/admin-dashboard.md](docs/admin-dashboard.md#mandatory-seasonal-and-reveal-contracts).

## Mandatory gifting contract

Every new reward or collectible must explicitly declare its gifting policy and cover the applicable typed gifting adapters before release. Reuse the authoritative definitions, server grant authority and shared reveal; never fabricate competitive achievements to grant a gift. Follow [docs/admin-gifting.md](docs/admin-gifting.md) and add focused catalog/authorization tests. During phased delivery, do not enable an incomplete grant path.
