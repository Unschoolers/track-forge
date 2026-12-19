# Online Guest Accounts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make online guest progression a first-class account mode with secure conversion, explicit locks and 30-day inactive guest cleanup.

**Architecture:** Keep numeric legacy Google partitions unchanged; issue disjoint guest IDs and resolve authenticated principal/capabilities on the server. Upgrade the guest ID in place through a unique identity binding. Keep offline local saves separate.

**Tech Stack:** TypeScript, Azure Functions, Cosmos, existing rotating device sessions, Capacitor/Tauri, Liquid Glass, Vitest.

**Spec:** docs/superpowers/specs/2026-12-18-online-guest-accounts.md

## Global Constraints
All requirements in the spec apply. No default TTL, feature flags, destructive migration, automatic inventory merge, unsigned offline imports or new economy. Existing account behavior and ownership are a non-negotiable regression contract. First guest-enabled release must include server denies, secure upgrade, cleanup and UI. Use remote branch feat/online-guest-accounts; push reviewed slices often.

## Review Focus
- Old APK/native registered user, numeric subject and device refresh still read same data.
- Guest registration conflicts and linked-ID lookup after lost responses never orphan/overwrite balances.
- Forged guest capability, direct restricted endpoint and seasonal/gift alternate grants cannot bypass restrictions.
- Idle cleanup vs account link/activity at day 30: registered and newly active accounts survive.
- Guest creation/restore failure and stale async completion never silently switch offline or another owner's data.

## Phase 1 — Guest identity and preservation (first development priority)
### Task 1: Backend principal, session and identity repository
**Files:** apps/api/src/auth/auth.ts, deviceSessions.ts, deviceSessionRoutes.ts, new guestIdentity.ts/identityStore.ts in auth; shared player-ID validator in src/domain/progression; account/accountDeletionStore.ts; corresponding apps/api/tests/auth and account tests.
**Interfaces:** PlayerPrincipal { userId: string; kind: 'guest' | 'registered' }; server identity resolver; session issuance/refresh uses durable owner. Existing gameUser retains string API where appropriate, with registered-only guard for restricted routes.
- [ ] Failing tests: legacy numeric subject resolves unchanged; guest ID cannot collide with Google subject; invalid/forged ID rejected; unknown or revoked guest session denied; old session rotation remains compatible.
- [ ] Implement shared ID validation separately from verified Google-subject validation, guest creation repository and session issuance (non-public until Task 2–5). Store account kind independently of ID. Use conditional writes, strong random credentials, bounded creation limits and replay-safe retries.
- [ ] Test focused auth/device-session and deletion suites; inspect numeric validators in API and client and document impact.
- [ ] Commit reviewed slice.

### Task 2: In-place secure registration
**Files:** new apps/api/src/auth/guestLinkRoutes.ts, identityStore.ts, existing deviceSessionRoutes.ts/auth.ts and account deletion admission; tests for identity binding and upgrade.
**Interfaces:** link authenticated guest with verified new Google credential, returns unchanged userId and kind registered; resolve verified subject to durable player ID in both legacy and device paths.
- [ ] Failing tests: new Google identity links same ID; existing Google account conflict leaves both intact; concurrent bind, cancellation, lost response, deletion race, old session refresh and account switch preserve data; guest cannot gain admin by claiming a subject.
- [ ] Implement conditional unique binding and recoverable linking transaction, no data copy, no anonymous transfer. Resolve all Google-auth paths consistently. Preserve legacy numeric identity when no mapping exists.
- [ ] Verify identity/auth/ledger tests and registered regression with pre-existing paint/XP/skins fixtures.
- [ ] Commit.

### Task 3: Server capabilities and locked reward paths
**Files:** apps/api/src/index.ts, cups/cupOfficialAttemptRoutes.ts and leaderboard handlers, racing/publicRankedRoutes.ts, social/friendRoutes.ts/inboxRoutes.ts/trackChallengeRoutes.ts, marketplace/trackMarketplaceRoutes.ts and community routes, progression/giftRoutes.ts/repository.ts/seasonal.ts/vehicleGiftStore.ts/outfitGiftStore.ts, relevant tests.
**Interfaces:** server-derived principal and shared capability decision; registered-only endpoint guard before Cosmos/verifier work. Guest XP and private track/paint operations remain authorized.
- [ ] Failing tests: direct guest calls cannot enter/submit official Cups or claim Cup rewards, equip avatars or legendary bodies, publish public tracks, access social actions or receive restricted gifts; allowed guest paint/XP/mastery works. Existing registered grants remain unchanged.
- [ ] Implement authoritative route and reward-grant gates; preserve ordinary paint/XP claims when a linked seasonal reward is restricted. Review every grant path and admin gifting eligibility. Keep Cup viewing separate from entry.
- Guest activities do not advance avatar-awarding seasonal quests; those quests can be advanced after registration while the event remains active. Guest quest paint and live-event progress continue normally.
- [ ] Run auth/cups/progression/ranked/social/marketplace tests.
- [ ] Commit.

### Task 4: 30-day inactive guest lifecycle
**Files:** apps/api/src/auth/identityStore.ts, new guestCleanup.ts plus timer registration, account/accountPurge.ts and accountDeletionStore.ts, existing account/purge/timer test patterns.
- [ ] Failing tests: inactive exactly 30 days eligible, active at 29 days not, registered never eligible, unknown status fail closed, concurrent activity/link defeats purge, retry resumes bounded cleanup, session invalidated, no unrelated account touched.
- [ ] Implement authoritative last-active time with bounded write cadence; guest-only indexed candidate query; conditional purge admission; coordinated deletion; dry-run report. Retain all legacy records and default TTL settings.
- [ ] Verify against synthetic data only; no production purge. Commit.

## Phase 2 — Guest UX and native session wiring (parallel independent UI work after contracts)
### Task 5: Client identity/session lifecycle
**Files:** src/application/progression/deviceSession.ts, cloudProgress.ts/cloudProgressWire.ts, playerIdentityCoordinator.ts, src/infrastructure/auth/nativeCloudProgress.ts, src/main.ts; tests/application/deviceSession.test.ts, cloudProgress.test.ts, cloudActivityQueue.test.ts, driverRaceFlow.test.ts, profileAvatarIdentity.test.ts, tests/ui/cloudAccountRestore.test.ts.
- [ ] Failing tests: guest creation/restore, offline fallback explicit, upgrade cancel/error retains guest, old Google response lacking kind reads registered, stale owner completion ignored, existing progression preserved.
- [ ] Extend existing session adapter with server-issued guest/registered principal and separate link command; never use destructive ordinary account switching for link. Expose guest creation only with complete backend contract. Reuse existing native session secure storage.
- [ ] Verify account/race/queue tests and native bridge compatibility. Commit.

### Task 6: Welcome/profile and reusable upgrade prompt
**Files:** src/ui/modals/accountWelcomeModal.ts, optionsPreferences.ts, playerNameModal.ts, avatarSelectionModal.ts, new secureAccountModal.ts, src/application/progression/profileAvatarContext.ts, src/ui/uiHost.ts, src/styles relevant existing menu CSS, tests/ui/accountWelcome.test.ts, playerName.test.ts and new secureAccountModal component tests.
- [ ] Failing component tests: explicit Start racing/Play offline/sign-in; guest initial always first letter, cannot equip avatar or show picker; tap avatar opens “Secure your account” and “Don't lose your data!”; dismiss and failure keep guest at same screen; registered avatar unaffected.
- [ ] Implement shared Liquid Glass modal with clear 30-day and device-loss copy, proper touch targets, focus restoration, no automatic input keyboard. Guest initial is text, not portrait artwork. Registered retains existing profile.
- [ ] Check 320/390 portrait and short landscape actual mobile viewport. Commit.

### Task 7: Restricted-feature UI and UX verification
**Files:** src/ui/modals/cupModal.ts, verifiedCupActions.ts, garageModal.ts, racerCollectionModal.ts, friendsModal.ts, inboxModal.ts, trackMarketModal.ts, trackPublicationModal.ts, src/ui/screens/homeScreen.ts; corresponding existing component tests.
- [ ] Failing tests: guest can see Cup reward but tapping entry, avatar, restricted collection/skin/social/publish actions opens reusable secure-account dialog, no restricted request; registered works unchanged; guest paint and XP remain usable; stale guest capability on upgrade refreshed.
- [ ] Wire capability checks to shared prompt, prevent duplicate dialogs, show only actionable meaningful locks. Keep guest legendary unowned previews out of Garage; promo in Cup. No hidden UI-only security.
- [ ] Verify component tests and real mobile screenshots. Commit.

## Phase 3 — Browser/itch.io
### Task 8: Browser auth origin proof of concept and separate release
- [ ] Validate actual itch.io iframe sandbox, origin/storage isolation, CORS, browser reload and session security. Do not persist sensitive guest/registered sessions on an unisolated shared origin.
- [ ] Choose and document safe browser adapter or dedicated protected origin; verify real auth and account linkage across mobile/desktop, separate from native guest release. If isolation cannot be proven, keep itch demo offline and give a safe full-game link.
- [ ] Add manually triggered Butler workflow after appropriate build/CI contract review; use secret API key and relative asset base; no automatic publish on PR.
- [ ] Add proof-of-concept security test and release smoke before publishing.

## Integration/release gate
Every task uses test-first focused verification and push reviewed commits. Run npm run verify:standards -- <current-main-ref>, npm test, API tests, npm run verify:ui -- <current-main-ref>, build and existing mobile/native gates. Run Graphify impact review, inspect all PR CI outcomes and do not merge until full guest-enabled slice and account protection are reviewed. Verify existing account fixtures and two account/device scenario. Existing production user records remain untouched by tests. Deploy API before clients; legacy clients must stay compatible. No purge of real players in development. Physical Android and actual itch iframe verification must be reported separately.
