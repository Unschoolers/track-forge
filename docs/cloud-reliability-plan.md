# Cloud reliability — three-phase implementation plan (2026-12-01)

## Problem and evidence

Returning Android players can repeatedly see Reconnect required. The existing client uses a memory-only Google ID token for each API request, clears authentication on HTTP 401 and relies on Credential Manager for restoration. During initial account restoration, a temporary API read failure also discards the newly acquired Google token. This is a confirmed code path, not proof of the cause of any particular device incident.

Calcul8 references (patterns only; no shared runtime dependency):
- [Session-first decision](https://github.com/Unschoolers/Calcul8/blob/main/docs/c4/model/decisions/0005-use-session-first-provider-neutral-auth.md)
- [Session refresh implementation](https://github.com/Unschoolers/Calcul8/commit/b07b8569b5f0c199cb2ab844ff35f2f18720428a)
- [Authenticated HTTP client](https://github.com/Unschoolers/Calcul8/blob/main/src/app-core/methods/ui/common/api-client.ts)
- [Sync coordinator](https://github.com/Unschoolers/Calcul8/blob/main/src/app-core/methods/ui/sync/sync-coordinator.ts)
- [Lost acknowledgement recovery](https://github.com/Unschoolers/Calcul8/commit/554a2fa887c6c05f7f05bb83ae35aecd7c119973)

## Non-negotiable invariants

Offline gameplay, local track/ghost/record libraries and pending activities survive all failures and upgrades. Cloud inventory remains server-authoritative. Same verified Google subject retains its existing userId; no re-import or account merging. Device upload consent remains account-scoped. No background UI prompts during gameplay, no network work on render/tick paths. No credential or user identifiers in diagnostic exports. Do not replay non-idempotent reward/paint operations after ambiguous failures. Reject stale responses after sign-out, account switch and cancellation.

## Phase 1 — durable authentication

**Player value:** sign in once; restore the same account across app restarts and normal credential expiry.

- [x] First slice: retain a memory-only credential across temporary returning-account read failures, distinguish HTTP 429 from authentication failure, provide retry without another Google prompt, and keep same-account verification.
- [ ] Capture a device reproduction and identify whether native credential acquisition, account session or inventory reads fail; distinguish cancellation, unavailable credentials, timeout, HTTP rejection and transport failure.
- [ ] Define a provider-neutral Track Forge server session contract: Google credential exchange, short-lived access session, rotating revocable refresh credential, session status, explicit logout. Validate Google identity on exchange; preserve existing subject-based identity. Store token hashes and expiry/revocation metadata in a dedicated TTL-enabled session container, with atomic rotation and concurrent refresh handling. Never store raw refresh credentials on the server or expose them to logs.
- [ ] Choose transport after signed Android/WebView verification. Prefer secure HttpOnly cookies if cross-origin cookie persistence and CSRF protection are reliable on the production Android origin; otherwise use a native OS-backed credential store and an explicit authenticated transport. Do not store refresh secrets in web localStorage. Enforce exact origin allowlists, CSRF for cookie-authenticated writes and strict capability checks.
- [ ] Introduce one session manager with bounded silent refresh and single-flight renewal. Keep session state independent of inventory availability, distinguish temporary failure from definitive revocation, guard in-flight work by account epoch. Only prompt after user action when genuine recovery requires it.
- [ ] Deploy additive backend contract first, keeping old Google bearer clients compatible. New client negotiates capability; fall back only on explicitly unsupported session contract, never after an auth denial. Do not remove legacy API support until old clients have migrated.
- [ ] Add tests for restart, expiry, concurrent refresh, lost refresh response, revoked token, offline recovery, wrong subject, account switch, sign-out and legacy compatibility. Validate on signed Android APK with foreground/background, cold launch, app update and actual API.

**Release gate:** normal expiry and restart do not open Google UI; server outage does not clear remembered identity; revoked credentials cannot authorize writes; no data/consent loss. Backend rollout and session storage provisioning are explicit operational dependencies, not automatic setting changes.

## Phase 2 — resilient HTTP boundary

**Player value:** temporary network and API errors recover without disrupting the game.
- [ ] Route account, progression, private track, ghost, record and personal sync calls through a shared authenticated transport.
- [ ] Bounded timeout, cancellation, retry with exponential backoff/jitter, Retry-After handling, explicit error taxonomy. Distinguish 401 (refresh once), 403 (denied), 409 (reconcile), 429/5xx/network (transient), invalid payload and cancellation.
- [ ] Replay a definitively denied request only after same-account renewal when the API guarantees authentication precedes side effects; retry ambiguous mutations only with a stable operation ID/idempotency contract or explicit read-back reconciliation.
- [ ] Redacted diagnostics: route, status, category, attempt count, duration, next retry, last success. Preserve useful failure cause; never log credentials or raw user payloads.
- [ ] Component/transport tests with injected fetch/clock; account switch during backoff, abort, refresh failures, repeated 401, Retry-After, timeout and safe/unsafe mutation behavior.

**Release gate:** fault-injected reads recover within a bounded budget; mutations cannot double grant rewards or charge paint; game remains playable offline.

## Phase 3 — resumable synchronization

**Player value:** reliable recovery across devices without losing local data or duplicating rewards.
- [ ] Audit existing PersonalSync manifest, pendingTracks, content-addressed uploads, activity queue and revision/receipt contracts before changing behavior. Preserve existing guarantees; do not copy Calcul8's workspace snapshot model.
- [ ] Single account-scoped coordinator for startup, foreground, manual and scheduled sync requests. Coalesce overlapping requests without losing queued work; defer heavy operations during gameplay/editor interaction.
- [ ] Persist pending work and acknowledgement checkpoints before sending writes. Reconcile unknown results by stable ID/hash/revision; preserve subsequent edits, explicit recovery-only mode and local deletions.
- [ ] Resume after process death or offline periods; classify conflict versus transient failure. Account change invalidates stale work without uploading another account's data.
- [ ] Test lost response after commit, partial page failure, process termination, concurrent devices, local change during sync, conflicts, quota/oversize failures, duplicate reward events and sign-out mid-sync.

**Release gate:** fault-injected two-device and restart scenarios converge with no data loss or duplicate reward, and explicit conflicts remain visible.

## Delivery and rollback

Each phase may have multiple small coherent PRs to main (first PR is the temporary-read recovery slice, not the complete Phase 1). Follow architecture.md, engineering-guidelines.md and change-workflow.md. Use component/domain tests before Playwright; use native and API integration tests at their actual boundaries. Run npm run verify and API/native gates where applicable. Review before merging; no CI bypass. Retain old backend capability during client migration and rollback. Do not modify production settings without deployment review. No physics changes or AI tuning required for this work.
