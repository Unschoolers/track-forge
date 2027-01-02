# Track Forge engineering documentation

Start here for **current team/agent guidelines**. Older specs and plans under `docs/superpowers/` explain historical decisions but are **not automatically current architectural authority**.

| Document | Use it for |
| --- | --- |
| [Architecture](architecture.md) | Component map, runtime flows, boundaries and invariants |
| [Solo Drift](drift-prototype.md) | Shared track editor, publication, personal bests, Drift tuning and handling checks |
| [Engineering guidelines](engineering-guidelines.md) | SOLID, DRY, data contracts, UI, rendering, performance, safety |
| [Testing guidelines](testing-guidelines.md) | Selecting, writing, consolidating, and deleting valuable tests |
| [Change workflow](change-workflow.md) | Delivery phases, verification, reviews, CI and regression handling |
| [Repository audit — 2026-11-21](repo-audit-2026-11-21.md) | Evidence-based improvement opportunities; **not** claims of fixed issues |
| [Five-slice refactor closure — 2026-11-22](refactor-closeout-2026-11-22.md) | Completed implementation scope, regression protection, and independent PR verification boundary |
| [LAN multiplayer](lan-multiplayer.md) | Direct cross-platform discovery and peer transport; Windows/Android verification |
| [Windows desktop packaging](windows-desktop.md) | Portable EXE contract, release pipeline, runtime dependencies and smoke checks |
| [Google Play Android bundle](google-play-build.md) | Closed-test AAB build, Play upload signing, and update separation |
| [Purchases](billing.md) | Stripe and Play coin packs, season Premium, receipts and release checks |
| [Release identities](release-identities.md) | Installed Android release, game provenance and verifier compatibility |
| [Event-driven push notifications](push-notifications.md) | Authoritative game events, FCM delivery, owner rules and rollout |
| [Admin gifting](admin-gifting.md) | Mandatory gifting policies, shared catalog and phased owner-to-player delivery |
| [Solo moderation dashboard](admin-dashboard.md) | GitHub Pages owner setup, grouped report review and triage |
| [Content Studio](content-studio.md) | Owner-only cosmetic authoring, validation, previews and publication boundaries |
| [Home racer conversations](racer-dialogue.md) | Racer personality, contextual scripted dialogue and synced choice history |
| [Dialogue bank pipeline](dialogue-bank-pipeline.md) | Curated racer lines, safe slots, cooldowns and offline asset production |
| [Public track moderation](community-moderation.md) | Player controls, operator queue, and Play release checks |
| [Playground](playground.md) | Admin authoring, Arcade Studio publication, verified scores, race isolation and adding games |
| [Mobile gameplay QA](gameplay-qa.md) | Touch/browser scenarios and limitations |
| [AI lane checker](ai-lane-checker.md) | Deterministic simulation diagnostics and regressions |
| [AI difficulty tuning](ai-difficulty-tuning.md) | Hard-first calibration, Green's grip advantage, and Easy/Normal/Hard ordering |
| [Race performance](race-performance.md) | Repeatable Chromium/Android measurements |
| [Race weather](race-weather.md) | Independent weather selection, reusable profiles, storm rendering and compatibility |
| [Night presentation](night-presentation.md) | Preview/race lighting parity and rendering budget |
| [Kids' Room environment](kids-room-environment.md) | Texture brushes, toy zones, glow-in-the-dark stars, notebook hills and adaptive roads |
| [Environment authoring](environment-authoring.md) | Per-theme paint and zone contracts, synthetic courses, art checks and day/night reviews |
| [Environment material presentation](environment-materials.md) | Ground, road and terrain styling, visual parity, caching, and performance limits |
| [World normal-map coverage](normal-map-coverage.md) | Runtime bindings, unpaired artwork and stale prop layouts |
| [Grass texture brush](grass-texture-brush.md) | Brush controls, cosmetic save contract, tile baking and regression checks |
| [Terrain elevation](terrain-elevation.md) | Ground and two hill levels, editor, surfaces, track compatibility, and future bridges |
| [Menu design system](menu-design-system.md) | Content-first layout, optical navigation, accessible primitives and screen-by-screen migration |
| [Player reward history](reward-history.md) | Read-only paint, collectible and progression receipt history; legacy timestamp and retention limits |
| [Reward provenance](reward-provenance.md) | Unified grant records, historical receipt coverage and owner rehearsal isolation |
| [Weekly Cup authoring](weekly-cup-authoring.md) | Import three race-ready courses and schedule standard or special weekly events |
| [Winter Legends Championship](season-championship.md) | Season eligibility, standings and settlement authority |
| [Vehicle artwork](vehicle-artwork.md) | Shared car silhouettes for race, flyover and selector; visual-only scope |
| [Road decorations](road-decorations.md) | Editor gestures, visual styles, saved tracks and replay isolation |
| [Recovery and checkpoint authoring](recovery-and-checkpoints.md) | Last road-contact recovery, automatic editor markers, safety and rollback |
| [Race replay exports](race-replays.md) | Hidden diagnostics trigger, all-car capture and export file contract |
| [Inbox challenge migration](inbox-challenge-deduplication-plan.md) | Canonical courses, bounded ghosts, completed rollout and compatibility |
| [Database migrations](database-migrations.md) | Reusable authenticated dry-run/apply workflow and migration retirement |
| [Track library storage](track-library-storage.md) | IndexedDB migration, durable writes and rollback |
| [Public track market](track-marketplace.md) | Publishing, creator ghosts, discovery and read-only downloads |
| [Authentication foundation](authentication-foundation.md) | Player identity, email codes, browser hosting and existing-account compatibility |
| [API request limits](api-admission.md) | Shared-network bursts, player budgets, replay capacity and rollout checks |
| [Google Play account deletion](play-account-deletion.md) | In-game and public request flows, account-scoped cleanup and rollout |
| [Nearby sharing](nearby-track-sharing.md) | Share tracks with approval and stay connected across rematches |
| [Refactor history](refactorplan.md) | Shipped milestones and historical backlog |
| [Parity audit](trackforge-parity-audit.md) | Earlier migration parity decisions |

## What belongs in docs

1. Put **normative, durable rules** here; use links rather than copying the same rule into several files.
2. Add a short design note for cross-cutting changes affecting save format, physics, multiplayer protocol, or rendering architecture. State invariants, alternatives, migration and rollback.
3. Update the relevant current page in the *same PR* when changing a contract.
4. Keep incident-specific observations in the audit or a dated investigation; separate **verified behavior**, **inference**, and **proposal**.
5. Prefer concise examples using real repository paths and real commands. Remove stale statements instead of piling on exceptions.

The root [AGENTS.md](../AGENTS.md) directs coding agents to these guidelines.
