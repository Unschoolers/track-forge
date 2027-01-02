# Delivery, review and verification workflow

Use small, complete vertical slices. Parallel work is welcome when ownership is clear; never merge independent unchecked changes just because they are finished.

## Phase 1 — Understand

- Confirm the player/developer problem and reproduce it with a saved track, platform, settings and expected/actual behavior.
- Read [architecture](architecture.md), [engineering guidelines](engineering-guidelines.md) and the relevant specialized doc.
- Find the authoritative owner and existing tests before designing a replacement.

### Mandatory dependency-impact review

Before editing an existing file or introducing a replacement, inspect its dependency and contract surface. Keep the review proportional to the change; do not turn a small fix into a repository-wide audit.

1. Identify the owning module, affected exports, commands, configuration keys, selectors or persisted/wire formats. Search both filenames and identifiers for direct consumers, re-exports, registration points and relevant transitive consumers.
2. Search for existing unit, component, integration and configuration contract tests, including tests that read source files, workflows or configuration as text. Read the relevant assertions and determine which invariants must survive the change.
3. For CI/build/package-script changes, inspect the workflow, its scripts and their callers, and the associated configuration/contract tests before modifying the workflow. For `.github/workflows/build.yml`, explicitly inspect `tests/config/androidWorkflow.test.ts`; also search for the affected job, step, command and workflow filename in other tests. For API, persistence and UI changes, trace the corresponding wire/storage readers, migrations, shared components and stable action selectors as applicable.
4. Record the affected consumers/contracts, existing test paths and exact focused verification commands in the PR. If no relevant consumer or test is found, record the search performed and any coverage gap. Run the affected tests before requesting readiness; when an executable checkout is unavailable, explicitly report what was not run and use the remote CI results. Do not treat search or code review as executed tests.

The review is repeated for newly discovered dependencies during implementation and at integration when parallel changes overlap. An intentional contract change must update the corresponding test to preserve the intended invariant, not remove an assertion just to make CI pass.
- For a cross-cutting change, write a brief plan with contract, invariants, alternatives, migration/rollback and verification cases. Avoid speculative redesign.

## Phase 2 — Implement

- Branch from current `main`. Keep one coherent concern per PR.
- Correct behavior at the narrowest owner. Do not duplicate domain logic in UI and Phaser.
- Add/adjust the **few high-value tests** that would fail on the bug; cover meaningful edges.
- Performance work includes baseline/reproduction and an equivalent after measurement, not just optimistic code.
- Agents can work independently on separate branches/files; integrator must review overlaps and cross-module assumptions before combining.

## Phase 3 — Verify

### Mandatory standards preflight

After installing the existing dependencies (`npm ci`, `npm ci --prefix apps/api`, and `npm install --prefix qa/code-quality --package-lock=false --no-audit --no-fund`), stage new files so the UI diff can see them. Run:

```sh
npm run verify:standards -- origin/main
```

Use the exact fetched PR base commit instead of `origin/main` when appropriate. The command runs all independent static checks and returns a nonzero status if any fails. It does not replace the remaining CI gates or change their severity. Fix all reported failures at their source before the next readiness review; do not suppress rules. The Frontend workflow likewise reports independent static failures together before starting expensive tests.

| Recurring standards failure | Required existing check |
| --- | --- |
| Invalid types, missing or unused declarations, incorrect property access | Frontend and API TypeScript checks |
| Biome errors/warnings, including descending CSS selector specificity | `npm run lint` |
| Cyclomatic complexity above 20, more than 3 nested callbacks or blocks, more than 5 parameters, explicit any, function over 80 code lines, file over 1,000 lines | `npm run verify:complexity` (existing test/vendor exemptions) |
| Cognitive complexity above 15 | `npm run verify:cognitive` (blocking in all player/admin UI and other strict scopes; remaining findings advisory) |
| Unapproved custom optics or duplicate seasonal reveal implementations | Existing UI material and seasonal boundary verifiers |

Magic-number severity remains unchanged. These checks use the existing rule configurations, not a second copy of the thresholds. A clean static report does not establish functional correctness. Run the affected unit/component and configuration contract tests identified by the dependency-impact review first, then the full verification and scoped device/browser tests. For mobile changes verify actual viewport, scroll, Back, focus and touch behavior in portrait and landscape; do not weaken a test solely because a redesign fails it. For test timeouts, distinguish a reproducible regression from runner contention; do not globally inflate timeouts.

Remote-only authors without an executable checkout must explicitly record missing verification and inspect the resulting CI failures before requesting merge. A pushed commit is not evidence that checks passed.

```sh
npm test
npm run build
```

`npm run verify` runs the complete JavaScript gate. Run `npm run qa:mobile` for touch/scene/browser changes, `npm run qa:mobile:production` for release boot and packaging changes, `npm run qa:lanes` and deterministic lane tests for AI/path changes, and the Android test/compile workflow for native changes. Do not assert a check passed unless executed or CI confirms it.

For native packaging, follow README signing/version instructions. Never work around mismatched certificates by telling users to overwrite saved data without a recovery path.

## Phase 4 — Review and integrate

Review for:

- Correct contract and meaningful edge cases; no weakened assertions
- Single behavioral authority and no prohibited dependency edges
- Backward compatibility, migration and malformed-input limits
- Resource cleanup, race conditions, asynchronous errors and native behavior
- Mobile input/accessibility, editor camera stability and render invalidation
- Measured performance impact and honest CI/test execution evidence

PR description:

```md
### User-visible change and reproduction
### Root cause and approach
### Invariants/compatibility protected
### Dependency-impact review (consumers, contracts, existing test paths)
### Tests run (commands + outcomes)
### Performance evidence (if relevant)
### Risk, rollback and follow-up
```

Open a PR to `main`. Fix blocking failures rather than hiding them. Rebase/refresh after concurrent merges; merge only after review and required gates. Update docs when changing behavior or an engineering contract.

## Handling failures

- **Unknown failure:** preserve logs, input track, seed and configuration. Explain the uncertainty.
- **Flaky test:** reproduce multiple times; separate timing/host noise from product behavior.
- **Regression:** add a minimal reproducer at the correct boundary before fixing.
- **Blocked verification:** state exactly what did *not* run; leave PR open rather than implying success.
- **Post-merge issue:** prefer a focused fix or revert with a preserved reproducer. No silent catch blocks or threshold inflation.

## Release boundary

GitHub's `build.yml` verifies PRs and main pushes without publishing binaries. Native checks run for their affected platforms; shared dependencies and unknown product paths conservatively select both. Ordinary web changes, non-native QA, documentation and unrelated CI changes do not compile native binaries. Native tests, shared bridge changes, platform dependencies and the native build workflow still select the relevant platforms. Windows verification uses the default Rust test profile; release-mode native tests and portable executable compilation and validation run only on explicit release builds. To publish, open Actions → Frontend → Run workflow, select `main`, and run it explicitly. This verifies the game and both native platforms, then signs the Play bundle and the regular APK in separate main-only environments. The release job downloads the signed AAB by the artifact ID returned by the Play signing job. It publishes exactly `trackforge-debug.apk`, `TrackForge.exe` and `trackforge-play.aab` under the same tag. A separate Steam-depot Actions artifact uses the same verified web release identity and a Steam-only native build. It is staged only on explicit main releases and is not a fourth GitHub release asset or a SteamPipe publication. See [Windows desktop](windows-desktop.md#steam-desktop-channel-private-staging-not-a-live-payment-release). The Play code is the Android code plus 1,000,000. Upload to Google Play and promotion remain manual. Test-only and documentation-only pushes do not publish or cancel a release. The full main-push diff must be resolved; missing history fails visibly. Changes to signing, native plugin APIs, Android permissions or installed-update behavior still require explicit native validation. The PR workflow must not gain signing secrets.


## Consolidated GitHub Actions workflows

- **Frontend** (build.yml): `build-scope` resolves the path policy once for all events. `frontend-checks` shares one checkout and npm installation for every existing static, unit/component, AI matrix and admin build gate; static checks still run before the expensive verification suites. `web-assets` independently stamps the verifier identity and bundles the same revision without repeating TypeScript compilation. Unsigned Android/Windows packaging and production smoke consume that exact artifact by ID as soon as it is available; development Chromium, lane and matched-physics checks start as soon as their inputs are selected. The required `web-build` check always runs and fails unless scope, assets and frontend-checks all succeed. Every existing publish/signing condition continues to require this gate, and native signing remains isolated. Content Studio component tests run once in the fast suite; `npm run test:content-studio` remains available locally. Admin builds remain scoped and deploy only from a verified artifact on main pushes; the manual Admin dashboard workflow remains available. Only manual Frontend dispatch on main publishes release builds; it waits for the same native, development browser, production smoke and lane gates. Matched physics requires a PR base or explicit base SHA. Ordinary main pushes do not run the browser or lane/physics jobs, and API-only changes do not publish game builds. The build.yml filename, required check context, artifact identity, and signing environments are unchanged. The independent build jobs intentionally repeat the cached npm install to reduce elapsed time without reducing coverage.
- **Backend** (deploy-api.yml): verifies/packages API changes on PRs, then automatically deploys eligible main pushes without toggling production settings, with a pre-deployment account-creation privacy key format check, mandatory Cosmos lifecycle checks and live authentication/CORS readiness. The unauthenticated route probes send the configured GitHub minimum client build (or `github/1.1` when no GitHub minimum is set), so they must reach the authentication boundary and return the expected 401 and CORS headers; 426 is a failed readiness check, not an acceptable substitute. PR jobs have no Azure credentials or deployment access. The API and isolated verifier archives share one clean production-only dependency installation and compiled staging tree. Archive the API before switching the staging host configuration and entry point for the verifier; do not mutate the API archive or deploy the verifier automatically.
- **AI & Physics Lab** (ai-optimization.yml): manual studies for optimization, balance, passing, jumps, lanes, matched physics, reliability, fast experiment and historic Hard AI diagnostics. Run the relevant AI tuning study before promoting changes intended to improve car times. No speculative optimization sweep runs on unrelated PRs. The all option runs the four standard tuning studies plus lanes; physics requires an explicit full base SHA.

### Main branch merge protection

Main must require pull requests and the always-running Frontend `web-build` check, Code quality `quality` check and Dependency graph check (select their actual GitHub Actions contexts in repository rules). Require branches to be up to date with main before merging, and disallow bypass, including administrators and automation. Conditional platform jobs must not be configured as individually required checks without a stable aggregate that accounts for their scope.

Before merging, verify that every required check succeeded for the latest PR head against the current main; also review all applicable optional jobs. A green check from an earlier commit, a pending check, or a skipped/cancelled required validation is not evidence of success. Revalidate after any change to the head or base. If main is broken, prioritize a focused repair or revert over additional feature merges. Do not bypass these rules for a repair.

These protections are repository settings, not automatically installed by editing this document. Retired workflow histories are retained by GitHub; only the live definitions are removed. Review the live check contexts before changing rules, and never bypass a required regression because a workflow was renamed.

### Browser shard timing keys

The browser QA runner uses testDir-relative names from Playwright's JSON discovery for its test lists, but the measured duration snapshot uses repository-relative names. Normalize only timing lookup keys, keep original selectors, and report the number of timing matches. A nonempty snapshot with zero matches is a configuration error rather than an apparently balanced run using only default weights. New tests still use the default weight and are never skipped.

## Player-facing release notes

The APK and Windows release share a customer-facing changelog. The publication job uses GitHub-generated PR candidates since the previous published Android build, then checks their changed files before publishing. Include game runtime changes only; exclude API, standalone Admin, CI, tooling, test and documentation-only work. Do not publish PR links, contributor metadata or the full compare link in the changelog. Changes confined to shared Admin/API contracts are internal too.

Use a concise player-facing PR title for game-only work. When a PR combines game changes with API or Admin work (including integration PRs), put a standalone `Player release note: <customer-facing sentence>` line in its description. Explain the player benefit, not the implementation. Without that summary, eligible mixed changes receive a single generic game-improvements entry rather than exposing their internal title. The filter never includes a backend-only PR even if it has a public note. If GitHub cannot provide the files or metadata, fail publication rather than falling back to unfiltered notes. Existing published release bodies are not rewritten by the pipeline change.

## Mandatory client release policy

One Frontend dispatch on main shares a tested production bundle across Android,
Windows and the [Azure and itch.io jobs](authentication-foundation.md#publishing-the-browser-build).
All four run independently after their required checks. The APK, EXE and separately built
Play AAB share one GitHub release. The Azure game must be at least as recent as
that release before the API can enforce its minimum. The offline itch.io
game can be retried independently. The Azure stamp and Butler version use
the run and attempt from the bundle, including when only a job is retried.

Android reads its release identity from the installed native package at startup. GitHub APK clients send its run/attempt and Play clients send its version code. Browser and portable Windows builds retain the existing embedded GitHub run/attempt contract. Authenticated gameplay APIs reject older or unidentified clients with HTTP 426 once the applicable release minimum is published. Authentication, account ownership and deletion fences still apply; the header is compatibility metadata, not security attestation. Logout and account deletion are deliberately exempt. No per-user flag.

The Home UI checks the verified latest GitHub asset or the Play minimum on entry, reconnect, and at most every five minutes while Home is visible; a known required update replaces normal Home navigation with the existing installer or Play Store action. In-progress races/editing are not interrupted. Offline local access is retained, including after a failed update check; failed checks never assert that the app is up to date. The API remains the compatibility authority for online requests. An update check does not block boot while the network is unavailable.

GitHub Android updates use app-scoped Download Manager storage and retain native pause/failure reasons and codes in the update screen. A transient status bridge failure must not stop monitoring; a 30-second lack of byte progress is reported without automatically canceling a potentially slow transfer. A channel-bound official browser download remains available while a transfer is pending or failed, and removal restores the verified release action. The browser path is an explicit recovery action, not a bypass of version enforcement or Android package signature checks. Real-device download and installation remain release smoke checks.

Deploy the compatible API before releasing the first mandatory-update build. The protected Frontend publication job advances the GitHub floor only after a complete, latest published release, never on PR/CI builds. A successful manual release remains eligible if main advances while it builds. Publication orders stable GitHub client releases numerically by run and attempt, not by current main or GitHub's latest marker, and only marks the highest published build latest after all three assets are uploaded. A higher published build (even if incomplete) blocks an older build from replacing latest. The Azure promotion rechecks this ordering and the latest download marker; an unexplained marker mismatch fails visibly rather than silently skipping enforcement. The Azure policy update shares the API production concurrency group; unchanged settings are not rewritten. The independent Play promotion is operator-controlled after full store availability. Release settings are version minimums, not feature switches. Both absent settings allow initial bootstrap. Once a GitHub floor is enforced, an absent Play floor means the Play online channel is unreleased and cannot be used until the first real Play promotion; it does not block GitHub APK or EXE use. Never clear a released minimum to bypass compatibility. A previous client lacking the header cannot bypass an active policy. A deliberate rollback requires operator review of a known compatible minimum and the archive migration state; never lower it automatically. See [Google Play builds](google-play-build.md#mandatory-play-version).

Before applying track-archives-v1, verify both supported distribution channels are compatible and the production API rejects an old authenticated client. Then perform the reviewed migration dry-run/apply/final dry-run. An older binary cannot be retroactively given the new modal, but the server refuses its gameplay requests.
