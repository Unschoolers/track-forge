# Track Forge mobile art direction • three-phase implementation plan

Planning baseline 1e8a245. Scope covers 14 supplied views. Compare each capture with current main before editing. Retain improvements already present. Follow [menu design](menu-design-system.md), [workflow](change-workflow.md), [engineering](engineering-guidelines.md) and [testing](testing-guidelines.md). Read the relevant feature docs before each slice.

## Phase 1 — Establish the visual system and prove it on difficult states

Six parallel Luna assignments. Start with before captures. Agree on existing selectors, helper signatures and example states before changing shared files. Deliver one working example per assignment using existing screens or component fixtures. No preview route or flag.

| Owner | Exclusive scope | Deliverable |
|---|---|---|
| Luna 1 | tokens.css, menu-controls.css, menu-glass.css, menu-dialogs.css | Reduce rim brightness and secondary highlights. Define selected, focus, disabled, pending and action states. Use graphite, warm white, ice-blue selection with shape or check, solid orange emphasis for the primary action and gold for rewards. Compare tabs in Garage, Quests and Career. |
| Luna 2 | Static art sources, menuGlass.ts, background styles | Keep the boot/Home session art. Scope quieter static compositions to track browsing, workshop, grid and stadium. Use selected environment art for Setup when available. Align optical source and background. Start with existing assets and scrims. Check bright and dark variants before commissioning new art. |
| Luna 3 | Shared circuit artwork and track content under ui/components | Prototype one shared summary with route, title, accessible author, optional ghost time and slots for screen actions. Compare a hairpin route, a simple loop, missing ghost and long author. Keep voting and library commands separate. |
| Luna 4 | masteryStars.ts, masteryChallenges.ts, carPicker.ts | Establish compact mastery, completed-car and selected-car states. Differentiate model from paint and favorite from achievement. Provide an example with a blue-painted Yellow pickup. |
| Luna 5 | Shared reward imagery, progress rows and status labels | Reuse paint art and earned/locked/claimable states. Demonstrate a 100-can gift and a completed quest. Preserve distinct actions for redeeming, claiming and inspecting. No new grant or reveal path. |
| Luna 6 | Shared icon and avatar presentation, social row fixtures | Reuse existing SVG family and account avatar with initial fallback. Prove long names, pending requests, presence dates, overflow focus and accessible labels. Avoid emoji controls. Keep authored message content intact. |

**Exit review.** Integrator owns app.css imports, shared-file extraction, documentation and any cross-owner adjustments. Compare rendered examples side by side at 320px and normal portrait. Reject nested lenses, unreadable artwork, ambiguous selection and per-screen optical CSS. Merge reviewed primitives before Phase 2. Record the approved reference captures and base SHA.

## Phase 2 — Implement all 14 views in parallel

Each owner works under src/ui/modals and src/styles with corresponding component tests. Split by destination into reviewable PRs. Move mixed selectors out of shared sheets once through the integrator. Use Phase 1 primitives. No concurrent edits to a file.

| Owner | Views and files | What the player should see and do |
|---|---|---|
| Luna 1 | Choose a Track and Discover • trackLibraryModal, trackMarketModal, track-library.css, track-market.css | Keep two columns in portrait. Give routes roughly 40–45% of normal card height where content allows. Align name, author, ghost and mastery. Use a bookmark or distinct favorite treatment. Move code, full tags and read-only detail to accessible disclosure. Keep Race, save, voting, moderation and own-track controls visible or directly reachable. Preserve filters, pagination and Back origin. |
| Luna 2 | Race Setup and Multiplayer • raceSetupModal, nearbyRaceModal, race-setup.css, nearby-glass.css | Lead with circuit, labeled difficulty, static map and compact mastery. Keep start/checkpoints, opt-in live view, car, laps, mode and Start clear. Aim for no scroll at 360×780 default text on ordinary solo setup. Allow scrolling on shorter screens. Group Host race, Join race and Host cup before transport settings. Show active transport and preserve consent, Receive and Discover. One Back action. |
| Luna 3 | Garage Tune, Appearance and Racers • garageModal, garagePaintPanel, garage-glass.css | Tune keeps the workbench, aligned meters, base vs upgrades, optional numeric details and explicit Save. Appearance owns the large car. Feature paint art, matching counts, equipped/affordable/locked labels, compact neon swatches, History and sync errors. Racers leads with available season cards, separate podium reward, account-wide equipped portrait and secondary Clear avatar. Respect release visibility and grayscale locked rules. |
| Luna 4 | Championship and Vintage Cup • cupModal, cup-glass.css | Preserve the hub grid. Emphasize rank, event identity and a single entry action. Use larger eligible full-color car and racer art, one deadline, concise tier rows and expandable settlement rules. Keep facts and final row clear of the start dock. Derive dates, eligibility and rewards from authoritative event data. Test expired and no-rank states. |
| Luna 5 | Quests, Career Rewards and Career Mastery • questsModal, careerModal, careerPresenter, career.css and dedicated quest styles | Make the next attainable reward or race the first useful content. Apply the detailed cases below. Preserve the same quest ledger, XP policy, mastery criteria and race commands. |
| Luna 6 | Inbox and Friends • inboxModal, friendsModal and dedicated social styles | Separate unread status from gift availability. Make the next action obvious and preserve request, block, challenge and claim semantics. Apply the detailed cases below. |

### Five additional captures and component acceptance cases

- **Quests.** Replace the account paragraph with compact sync status and a visible failure/reconnect path. Show the featured car and weekly boost alongside the weekly context, with daily eligibility clear. Use one icon family. Show progress for unfinished rows, a prominent Redeem for available rewards and a quiet check for redeemed rows. At 5/5 highlight any outstanding bonus before celebrating completion. Preserve reset time and expiry warning. Test 0/5, partial, bonus pending, fully redeemed and failed redemption.
- **Inbox.** Label the existing combined filter “Unread & gifts”. A read message with an unclaimed gift stays visible. Show the gift art, quantity and Claim action once. Avoid an isolated “0 unread” above a pending gift. Do not infer a global gift count from one page. Keep bulk action wording explicit about marking read and claiming gifts. Verify pagination, partial failure, claim retry, duplicate taps and challenge messages.
- **Friends.** Keep Add a friend reachable with keyboard open. Group incoming, friends and sent requests with counts. Use equipped portraits or initials, relative activity and clearly labeled actions. Show ghost requirements where a challenge is initiated. Verify a long name, missing avatar, offline error, pending request, no eligible ghost and focus restoration after overflow.
- **Career Rewards.** Open near the first unclaimed earned reward, otherwise the next unlock. Keep previous milestones reachable and avoid resetting scroll on updates. In the sample, label 8,020 / 15,500 as lifetime XP and show 520 / 8,000 for level progress or 7,480 XP remaining alongside the bar. Feature the next 25 cans. Verify exact thresholds, missed claims and all claimed.
- **Career Mastery.** Lead with 2/36 and the next objective. Replace repeated “Progress toward mastery” with a small circuit shape, star count, car wins and one action such as Race Red. Distinguish the car already won from the next target. Verify Playroom launches Red, Chapo launches Blue, plus empty and fully mastered lists.

**Exit review.** Check all 14 paired captures and component results before integrating each slice. Confirm Garage dirty draft and return paths, Discover from Home and Nearby, Setup to Garage and back, and Career to the correct track/car. Revert a failing slice independently. Do not advance with blocked actions or hidden rewards.

## Phase 3 — Cross-review, fix and release verification

Run six independent reviews against the same integrated commit. Reviewers send findings with reproduction steps and screenshots to the original owner. Original owners push fixes on their branches. Integrator retests the combined result.

| Reviewer | Assignment |
|---|---|
| Luna 1 | Career and Quests against authoritative progress, reset, claimed and offline states. |
| Luna 2 | Garage, including dirty Tune, immediate cosmetics, locked art and seasonal visibility. |
| Luna 3 | Championship and Vintage Cup rank, deadlines, art eligibility and dock clearance. |
| Luna 4 | Inbox and Friends, including pending gifts, keyboard, failed requests and Back. |
| Luna 5 | Setup and Multiplayer with short landscape, long labels, transport changes and navigation. |
| Luna 6 | Library and Discover with long authors, variable metadata, own tracks, scrolling, voting and moderation. |

### Integration and evidence for every phase

1. Branch from reviewed main using `art/p<phase>-l<owner>-<slice>`. Create remote branches before edits. Push the first test or fixture, each working slice and review fixes. Record base SHA, files, checks and screenshot links in each PR. Flag ownership conflicts before editing. Keep review-only findings on the PR.
2. Preserve shared LiquidGlass.dev through createModalFrame/createMenuLayout, button and createUiSurface. Classify dense rows, artwork and live content explicitly. Keep the eight-lens library cap, one lens per group, 44px targets and 48px primary actions. No live canvas sampling, idle loops, new framework, feature flags, schema, balance or reward changes.
3. Run focused tests first, including tests/ui/{questsModal,careerModal,inboxModal,friendsModal}.test.ts where relevant. Run `npm run verify:ui -- origin/main` on each UI branch. Run `npm run verify` and `npm run qa:mobile` on integration. Fix failures at their source.
4. Capture each changed destination at 320px portrait, ordinary portrait and short landscape. Include populated, empty, loading and error states where applicable. Check enlarged text, safe areas, keyboard focus, Android Back, high contrast, reduced motion/transparency, Low graphics and desktop reflow. Verify no inaccessible content behind fixed actions.
5. Compare the same device and data before/after for menu opening, long-list scrolling, active lenses and repeated navigation teardown. Record Android WebView evidence separately from browser captures. Integrator gives final visual approval after reviewing the actual images. Record unavailable checks as pending. Roll back screen PRs before dependent shared primitives if necessary.
