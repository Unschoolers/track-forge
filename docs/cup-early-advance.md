# Early Cup closure and advance

## Approved behavior

The owner may end the currently active Cup early and advance the next published Cup. The next Cup starts at the authoritative server cutover timestamp and retains its original scheduled end. All later scheduled Cups keep their existing dates. The previous Cup retains its week ID, standings, exact ruleset and normal podium rewards, without a minimum participation threshold. Paint boosts switch with the active Cup, not with the civil calendar. The operation is irreversible and requires explicit confirmation of both selected revisions.

## Identity and timing

Keep existing Monday-based week IDs as competition identifiers: they are already embedded in leaderboard partitions, saved races, podium candidate IDs and reward receipts. Do not repurpose these identifiers as clocks. Retain the canonical ruleset snapshot and practice receipt unchanged; effective start/end are separate lifecycle metadata. A transition links consecutive selected weeks, both exact revisions and a single server-issued cutoff. Effective intervals are half-open. For an initial early advance, the previous window ends at the cutoff and the successor begins at that cutoff, with its original end retained.

The read-only preview in this draft validates the current legacy/managed selection and an already published open successor. Publish the practiced successor normally before advancing. No preview result authorizes a write; the actual cutover timestamp is determined at commit. An arbitrary future draft, a skipped week, a completed selection, and an unverified next Cup must not be activated.

## Required implementation slices before activation

1. **Authoritative lifecycle storage:** one committed transition must select both effective windows atomically. Persist exact revisions, original start/end, cutoff, and stable operation identity; validate on every read, fail closed on malformed storage, make retries return the same result. Do not overwrite any existing manifest or revision. Archive the active legacy definition before moving off it. Serialize concurrent replacement, cancellation and advance against the same lifecycle authority. A mere read of the old leaderboard followed by a write is not a fence.
2. **Score admission and settlement:** fence all legacy and managed result writes, including retry loops, against the committed closure. Drain or durably account for in-flight admitted writes before freezing standings and issuing normal rewards through the existing idempotent podium settlement path; maintain the existing settlement grace as needed for in-flight writes. The previous week's pending candidates must become discoverable after early closure (not only after the next Monday). Preserve deletion/withdrawal and moderation behavior. No minimum number of participants. Reject late submissions, including stale queued/offline results, and isolate successor leaderboards by its unchanged week ID.
3. **Server consumers:** resolve effective active competition for configuration, courses, leaderboard/ghost requests, score checks, reward reconciliation, automatic scheduling, admin calendar, and paint claims (including historical earned-at lookup). Never expose unscheduled future data. Retain fixed quest period IDs; only the featured car lookup uses effective Cup time. Prevent already advanced successors being edited or cancelled as if they were still future.
4. **Game clients:** current Cup selection must come from the server, not weeklyCupId(Date.now()). Validate lifecycle metadata and effective start/end separately from the immutable snapshot and revision; use it for garage, countdown, ghosts, checkpoints, resume, publication queue, history and reward discovery. Preserve local completed race data and reject stale online submissions. APK and EXE both need a compatible release before an advance is allowed; use existing release floor enforcement. Establish the Play baseline when that channel launches. No feature flag.
5. **Admin:** add a Liquid Glass danger action, End Cup early & advance, showing current/next title, effective UTC cutoff, original successor end, reward consequences and irreversibility. Confirm exact revisions, then commit once. On ambiguous outcome refresh authoritative calendar rather than retrying blindly. Subsequent scheduled events remain unchanged. Verify component behavior on mobile.
6. **Verification:** tests for concurrent closure/admission, stale revisions, duplicate confirmation, storage failures and retry, empty standings, exact podium ties, prior reward reconciliation, paints at the cutoff, successor score/ghost isolation, resume and later calendar dates. Test actual APK and EXE and enforce their compatible minimums before production activation. Review repeated advances explicitly; the first slice only plans a single adjacent advance inside the original current window.

## Delivery state

This draft includes the pure schedule plan, the owner-authorized GET /trackforge/admin/cup-advance preview, and a conditional-write lifecycle store with durable writer reservations and an exclusive advance reservation. The single permanent inbox record in the nominal-week partition commits both windows together. Reservations deliberately do not expire: an ambiguous remote write must be reconciled before release. Weekly leaderboard publication and active withdrawal now reserve the competition's own gate through the complete record mutation and retry loop. Both use the effective active competition; early-closed candidates become discoverable after the existing grace, and settlement fails closed while any score reservation remains. Unknown record-write outcomes retain the durable reservation; definitive conflicts release it. Server configuration, course authorization, featured paint earned-at selection, calendar and automatic scheduling now use the effective active identity. Responses carry a validated optional effectiveWindow without changing the practiced snapshot hash. Manifest replacement/cancellation uses a durable schedule reservation and refuses either committed selection. Creating a missing future manifest remains create-only; early advance requires an existing successor. Account deletion (which currently removes Cup records outside this fence), moderation invariants, atomic advance orchestration and client consumers still require integration before enabling closure. A crash-recovery/reconciliation procedure is still required, and a second advance is permitted only after the successor's nominal start. It deliberately does not expose a live early-close action, modify standings, award rewards or change current events. Do not merge as a complete feature until the admission fence, persisted lifecycle, consumers, release gates and UI are implemented and verified. PR #936 is the existing migration-retirement / distribution prerequisite and must be integrated before production use.

Client slice: authenticated transport supports the server-selected current Cup without a nominal week filter. Championship fetch, garage preparation, race start, configured resume and publication revalidation use that current selection; saved configured Cups use effective windows for local eligibility. The Championship menu displays the server-selected identity and actual end time. Leaderboard browsing, settlement notices, automatic refresh while open, remaining legacy checkpoint paths and release verification are still outstanding.

Leaderboard browsing resolves the current identity from the server before loading standings and preserves navigation to the previous competition. Seasonal reward coverage verifies the unchanged seasonal reward identity and single-finisher podium tier. Remaining client concerns include live refresh and early settlement notices.

Admin authoring follow-up: show automatic Legendary racer cards and podium avatars for the selected car independently from optional registered vehicle-body cosmetics. Green's standard podium rewards already exist; no new grant or paint reward was invented. Published definitions still require a new exact-revision draft and receipt for changes before admission locks.

Legendary racer consolidation: the alternate-pose card is the sole Legendary Weekly Cup racer entitlement and equippable avatar. Legacy podium IDs normalize on read/equip without fabricating card history. Historical snapshot fields, revision hashes, existing awards, and optional Vintage skin grants remain unchanged. Cup Studio and Garage show the actual Legendary artwork; no separate podium-avatar reward or preview remains.

Activation: the owner-only POST /trackforge/admin/cup-advance accepts exact previous and next revisions plus a confirmed enforced release policy. It reads the lifecycle ETag before selecting manifests and freezing sorted anonymous elapsed times (max 50,000 finishers); a Cosmos same-partition conditional batch commits the cutover and any missing legacy archive together. A changed gate rejects the operation. Retry of the same selection returns its committed plan. Schedule writers reserve the predecessor and own gate, active solo account erasure participates in the score fence, and early reward counts use the frozen anonymous distribution. A release promotion records the exact verified APK/EXE floor (and Play floor if released); no advance is allowed on the previous publication-only minimum. The Admin Center review displays both titles and original next end date and requires explicit confirmation. Ambiguous advance responses refresh the calendar. Outstanding durable result/schedule writer reservations still require reconciliation; do not clear them merely because a timer expired. Live-device verification and full CI remain mandatory.

The open Championship checks the authoritative current selection every 60 seconds only while mounted and signed in; unchanged selections do not trigger a rerender. The previous-Cup notice uses the effective early cutoff rather than the nominal Monday boundary.

## Critical closure safeguards

The irreversible POST requires strongly consistent reads of the lifecycle gate,
both selected manifests, and the records partition used to freeze rank times.
Session consistency alone is not a cross-worker visibility guarantee. The
conditional batch still rejects any intervening reservation. Do not fall back
to a weaker read if Cosmos rejects Strong: closure must fail without changing
the schedule. Verify the production account supports Strong before activating
this operation; the PR does not change account-level consistency, RU settings,
or the release floor. Existing gameplay reads retain their previous consistency.

Writer reservations now persist their creation time and a durable writing
phase. Only a reservation that has not entered writing may be reclaimed after
two minutes, using the same lifecycle CAS. An interrupted caller cannot start
a remote mutation after its reservation is removed: the transition to writing
must succeed first. Reclaim happens during new admission, optimistic closure,
or settlement. Legacy reservations without metadata and started mutations are
never expired automatically.

**Remaining recovery boundary:** a started operation whose acknowledgement or
release was lost still requires reconciliation; elapsed time does not establish
that its remote request is finished. Do not delete the lifecycle record or
manually release a writing token on age alone. Record the affected gate and
operation token, preserve diagnostics, and establish that no original request
can still commit before any operator repair. An automated per-operation
reconciliation protocol for those cases is not included here. Production
activation remains blocked until that recovery path and the live consistency
contract have been verified.

## Follow-up: flexible end dates and featured cars

The owner requested that Green Monster end on December 21, not December 28, after advancing it. Future slots move with the new boundary; their immutable nominal week, revision, course bytes and reward identities do not change. The first successor uses the chosen UTC end date; every later slot retains its seven-day duration. Repeated shifts derive the next plan from effective (not nominal) windows. Date-only changes must not invalidate practice. Car changes change the ruleset and require a replacement draft and exact new practice receipt; the draft composer can reuse the stored frozen exports with no downloads or uploads. A mismatched extra vehicle skin is not carried across a car change. Existing published configuration remains active until replacement publication succeeds. This follow-up starts with pure calendar arithmetic and the draft reuse workflow. Before exposing date changes, wire an authoritative durable calendar anchor to the atomic closure transaction, adjust every server consumer and client decoder, verify settlement/account deletion, and promote the new client release contract. The previous advance endpoint stays unchanged until these gates are complete.

### Published title corrections
A typo fix is presentation metadata (`displayTitle`) on the selected manifest, never a mutation of the hashed snapshot. The existing authorized admin route accepts the selected revision and expected title, validates the replacement, and CAS-updates the manifest. Locked admission is not a blocker for this presentation-only action. Championship and the Admin Center show the corrected title; older clients ignore the optional field until updated. Historical revision and practice records are unchanged.

### Active end-date correction
After an ordinary early advance, the active published successor may be shortened before its nominal start (or later shortened again on an already adjusted calendar). The owner confirms the expected current end, exact revision and new future UTC midnight. The calendar uses a bounded, CAS-protected adjustment history on the inaugural lifecycle row; it projects seven-day future windows without touching revision IDs or track bytes. The next Cup must already be published. The v2 native release floor must be promoted first. Legacy early advance is blocked once the calendar is shifted until it too supports shifted identities; use end-date editing instead. No production data is modified by this PR.
