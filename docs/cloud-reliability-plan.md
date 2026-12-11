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
- [x] Define a provider-neutral Track Forge server session contract: Google credential exchange, short-lived access session, rotating revocable refresh credential, session status, explicit logout. Validate Google identity on exchange; preserve existing subject-based identity. Store token hashes and expiry/revocation metadata in a dedicated TTL-enabled session container, with atomic rotation and concurrent refresh handling. Never store raw refresh credentials on the server or expose them to logs.
- [x] Implement native Android Keystore AES-GCM storage and explicit bearer transport. Do not persist credentials in WebView storage or Android backup. No ambient cookies; exact CORS allowlist remains in force. Signed Android validation is still a release gate.
- [x] Introduce one session manager with bounded silent refresh and single-flight renewal. Keep session state independent of inventory availability, distinguish temporary failure from definitive revocation, guard in-flight work by account epoch. Only prompt after user action when genuine recovery requires it.
- [x] Implement additive backend and rolling-deployment negotiation; legacy bearer is allowed only after an explicit unsupported response or successful authenticated old-version discovery. Never downgrade after an auth denial or when an enabled server advertises support. Existing APKs remain compatible. Deployment/activation remains pending.
- [x] Add application and API regression tests for restart, expiry, concurrent refresh, lost refresh response, revoked token, offline recovery, wrong subject, sign-out and legacy compatibility. CI execution and actual signed Android/API integration verification remain pending.

### Operational rollout

1. Merge and deploy the additive backend with `TRACKFORGE_SESSIONS_ENABLED` absent/false. No emergency switch changes; legacy authentication remains available.
2. Provision a `sessions` Cosmos container in `trackforge-prod`, partition key `/id`, default TTL `-1` (per-document TTL enabled). Device sessions have 60-day absolute expiry; rotation updates TTL to the remaining lifetime. Access credentials expire after one hour and are renewed silently. The previous access credential can finish in-flight requests until its original expiry. Storage uses managed identity and point reads; raw credentials are never written to Cosmos. Indexes are not needed for the point-read session contract.
3. Verify managed identity data-plane permission on the new container, then deliberately enable `TRACKFORGE_SESSIONS_ENABLED=true` and run Backend workflow/production readiness probes. It verifies the session container metadata and synthetic item lifecycle, and unauthenticated exchange/refresh/logout rejection. Routine deployment never provisions or toggles the flag.
4. Install a signed Android APK and verify cold launch, background/foreground, expiry, interrupted renewal, account switch, and online/offline logout with the real API. An existing player may need to complete Google sign-in once to establish the new device session. Offline logout removes the local credential; remote revocation cannot be guaranteed without connectivity and is reported as a failure rather than claiming success.
5. Do not turn the session flag off as a routine rollback after migration: already-issued durable sessions would become temporarily unavailable. Keep the additive endpoints and roll back the frontend if needed.

**Release gate:** normal expiry and restart do not open Google UI; server outage does not clear remembered identity; revoked credentials cannot authorize writes; no data/consent loss. Backend rollout and session storage provisioning are explicit operational dependencies, not automatic setting changes.

## Phase 2 — resilient HTTP boundary (merged; frontend/backend CI passed)

**Player value:** temporary network and API errors recover without disrupting the game.
- [x] Route account, progression, private track, ghost, record and personal sync calls through a shared authenticated transport.
- [x] Bounded timeout, cancellation, retry with exponential backoff/jitter, Retry-After handling, explicit error taxonomy. Distinguish 401 (refresh once), 403 (denied), 409 (reconcile), 429/5xx/network (transient), invalid payload and cancellation.
- [x] Replay a definitively denied request only after same-account renewal when the API guarantees authentication precedes side effects; retry ambiguous mutations only with a stable operation ID/idempotency contract or explicit read-back reconciliation.
- [x] Redacted diagnostics: route, status, category, attempt count, duration, next retry, last success. Preserve useful failure cause; never log credentials or raw user payloads.
- [x] Component/transport tests with injected fetch/clock; account switch during backoff, abort, refresh failures, repeated 401, Retry-After, timeout and safe/unsafe mutation behavior.

**Release gate:** fault-injected reads recover within a bounded budget; mutations cannot double grant rewards or charge paint; game remains playable offline.

Implementation: CloudHttpTransport is the shared authenticated application boundary. Default GET/HEAD budget is three attempts, 12 seconds each, exponential jittered 250/500 ms delays, respecting Retry-After up to three seconds per in-call wait (larger Retry-After returns a classified failure and suggested retry time). One attempt for ambiguous POST failures; no automatic replay after timeouts, 429/5xx or network errors. Caller and account-epoch abort signals cancel both requests and backoff, including stalled body reads. DeviceSessionClient bounds authentication response bodies and may replay one audited write only after a definitive HTTP 401, renewing the same opaque token family. The audited handlers authenticate before any effects; unknown writes and legacy Google mutations are not replayed. A repeated denial is final; no Google UI is opened by the transport. The session storage adapter confirms container existence on a missing item so missing infrastructure is not interpreted as revocation. Diagnostics include a rolling 16-event metadata-only history and last success, exposed in the existing Profile diagnostic export. No credentials, account identifiers, query values, or response payloads are recorded. Long Retry-After scheduling and durable mutation read-back belong to Phase 3. CI and real signed APK/API fault validation remain release gates.

## Phase 3 — resumable synchronization (implementation; verification pending)

**Player value:** reliable recovery across devices without losing local data or duplicating rewards.
- [x] Audit existing PersonalSync manifest, pendingTracks, content-addressed uploads, activity queue and revision/receipt contracts before changing behavior. Preserve existing guarantees; do not copy Calcul8's workspace snapshot model.
- [x] Single account-scoped coordinator for startup, foreground, manual and scheduled sync requests. Coalesce overlapping requests without losing queued work; defer heavy operations during gameplay/editor interaction.
- [x] Persist pending work and acknowledgement checkpoints before sending writes. Reconcile unknown results by stable ID/hash/revision; preserve subsequent edits, explicit recovery-only mode and local deletions.
- [x] Resume after process death or offline periods; classify conflict versus transient failure. Account change invalidates stale work without uploading another account's data.
- [x] Test lost response after commit, partial page failure, process termination, concurrent devices, local change during sync, conflicts, quota/oversize failures, duplicate reward events and sign-out mid-sync.

**Release gate:** fault-injected two-device and restart scenarios converge with no data loss or duplicate reward, and explicit conflicts remain visible.

Implementation: retain the existing controller serialization gate for startup inventory, manual operations and automatic account sync; queue a single trailing automatic pass per owner instead of dropping overlapping lifecycle requests. Heavy automatic work only runs foreground, online, idle home; abort on navigation/background/disconnect and resume from durable checkpoints. Automatic retry budget: four additional sync passes with 1/2/4/8-second backoff or the server's longer Retry-After. A stale listed version (404) or conditional-write conflict (409/412) during the library phase triggers a fresh list/merge, not replay of an old write. Actual divergent track edits remain visible and require manual resolution. Explicit recovery stays read-only; conflicting/manual operations while busy return an actionable error rather than inheriting a different request's result. A later lifecycle event can retry after the automatic budget is exhausted. Long server retry hints also survive the startup-to-entry transition in memory; process restart rediscovers server throttling normally. Pending writes and activity IDs, not timer state, are durable.

Use the existing account-specific manifest, adding pendingWrites maps for track/score/ghost while preserving pendingTracks for older APKs. Persist hashes before upload, compare only the current remote hash on restart, then acknowledge/checkpoint. Never persist another full copy of a replay or track. Local track deletion remains local; a restored track's baseline hashes the intended normalized save rather than any subsequent edit. Pull a full paginated listing before merging/writing; on partial failure restart that listing. Scores and ghosts keep the existing local merge policies; subsequent local results remain available for the next pass. The activity queue already uses stable IDs and server atomic receipt+projection commits; serialize overlapping same-owner/epoch flushes and remove only acknowledged or legitimately expired IDs. No generic automatic retry for claim/paint/outfit operations, no new offline quest accrual, no historical migration, no new API/container/flags. Existing API conditional writes and receipt regression tests remain authoritative. Tests added for lost acknowledgements across kinds, storage failure, pagination, concurrent account/track changes, activity queue coalescing, retry scheduling, cancellation and logout. CI and actual signed-device two-account/restart fault validation are release gates.

## Delivery and rollback

Phase 1 is implemented on the existing PR #548 branch to avoid overlapping authentication changes. Subsequent phases use coherent PRs to main. Follow architecture.md, engineering-guidelines.md and change-workflow.md. Use component/domain tests before Playwright; use native and API integration tests at their actual boundaries. Run npm run verify and API/native gates where applicable. Review before merging; no CI bypass. Retain old backend capability during client migration and rollback. Do not modify production settings without deployment review. No physics changes or AI tuning required for this work.

### Connection UX follow-up

A new explicit Google connection establishes owner-scoped device sync consent in the same flow and queues the existing Phase 3 coordinator. Silent restoration/reconnect does not change consent. Existing unconsented installations are not silently migrated, and explicit opt-out remains available. No new persistence schema or API is necessary.

### Android restoration diagnostics

Native session operations expose a bounded, metadata-only history of storage, Google credential acquisition, exchange, refresh and restoration. The last failure survives successful recovery within the process; no exception text, token, user ID or response body is exported. Device session mode and access expiry are distinct from Google JWT expiry. A cancelled startup inventory read can retain an already acquired same-account device access token without publishing a partial account; the next restore reuses it. Profile distinguishes this paused restoration from a definitive reconnect requirement. Explicit sign-out and account switches still invalidate stale work. Real signed-device verification remains required.

### Lifecycle pause classification

Automatic synchronization pauses on navigation, backgrounding, offline transitions or account changes. Record the last pause phase, timestamp and reason independently of the current error; a deliberate pause must not create an error or overwrite a prior genuine failure. The existing pending-work coordinator resumes at the next eligible home/online/foreground transition. The transport continues to record cancelled requests.


### Personal sync request classification

The metadata-only transport history distinguishes personal-sync list, download, upload and retirement archive operations and the fixed track/score/ghost categories. It still excludes all identifiers, cursor values and credentials. This allows a device export to distinguish repeated payload restoration from listing round trips. The rolling history remains bounded; Cosmos request charge and per-operation server time are not yet included.

### Refresh latency investigation (build 3628.1)

A device export measured 4,997 ms for session restoration, including 4,875 ms in refresh and 65 ms in the two durable writes. The later full synchronization took 5,513 ms, including 0 ms in the account phase; do not conflate the two timings. Home entry queues the existing account/reward/library pipeline, and a fresh account does not skip the library phase.

The refresh response adds fixed, integer-millisecond Server-Timing metrics for the session read, account-deletion check, conditional session replacement (when needed), and total rotation. Repeated stages accumulate across conditional-write retries. The client exports the most recent refresh request duration and only these allowlisted numeric metrics; older backends omit the header and remain compatible. Server total excludes request transit and work before the rotation handler; the difference is not proof of a cold start. No identifiers, raw headers, credentials or payloads are exported. Existing rotation, revocation and account-deletion policies are unchanged.

Compare cold and warm device launches and repeated returns to home separately. Collect several samples and compare p50/p95 before optimizing the measured bottleneck. A recent successful home sync may still trigger a full library pass; reducing that work requires preserving local changes, remote updates and retry behavior. Do not suppress it just to hide the delay.

### Secure access reuse

Confirmed access credentials and their original expiry are now stored alongside the refresh credential in the existing native encrypted store (Android Keystore/no-backup file; Windows Credential Manager). Restore reuses only the same owner/family with more than one minute remaining; the server remains authoritative on every request. Pending rotations always take precedence and are persisted without the cached access credential before transmission. Legacy refresh-only records rotate once; older builds ignore the additive access field. Sign-out clears the entire native record. No Google credential is persisted, no token lifetime changes, and no new storage key or flag. Cached tokens avoid one refresh HTTP request and two durable writes on eligible restarts; cold/warm device timings remain to be measured.
