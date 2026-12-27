# Event-driven push notifications

## First vertical slice

Azure remains the authority for game schedules, player identity and operator
commands. Firebase Cloud Messaging (FCM) is a delivery adapter, not a second
database, authentication service, or hosting platform.

```text
Published Cup and Season schedules
      │  five-minute observation, effective UTC window
      ▼
Typed game event (stable ID, type, occurrence time, template variables)
      │  durable, idempotent creation
      ▼
Notification job / rule snapshot (Cosmos)
      │  bounded timer worker, retry / expiration
      ▼
FCM HTTP v1 ───► opted-in installation (Android / PWA)
```

Manual scheduled announcements enter the same notification job pipeline. The
existing Admin Inbox announcements, challenge rewards and audience snapshots
continue to have their existing semantics; a push does not deliver items or
grant progression.

This is a small event-driven slice, not a replacement for all existing
application flows. A future event type or consumer must have a real authoritative
producer, stable identity, validated payload, deduplication semantics and its
own delivery contract. Social notifications use a recipient-scoped audience,
not the public broadcast path. Do not add a general event broker or new Azure
resource until there is an actual need for additional subscribers or throughput.

## Events and owner operations

The Notifications destination retains the existing inbox announcement composer.
Use its Push notifications view to configure enablement and title/body templates
independently for the following automatic events:

| Event | Occurrence | Identity |
| --- | --- | --- |
| `cup.started` | Active effective start, observed within one hour | Cup week + started |
| `cup.ending` | At most 24 hours before effective end (after the start window) | Cup week + ending |
| `season.started` | Active season start, observed within one hour | Season ID + started |
| `friend_request.received` | When a friend request is committed; expires with the 30-day request | Relationship ID |
| `challenge.received` | When a challenge or reply is committed; expires with the 90-day inbox item | Stable challenge source ID |

The variables are `{{name}}`, `{{startsAt}}` and `{{endsAt}}` (dates are UTC ISO
strings). Cup display titles and effective dates use the same server resolver
as the player-facing Cup; legacy and fallback competitions use that authority as
well. Winter Legends uses the immutable first season definition, and later
seasons use the published registry. Drafts, cancelled seasons and private
rehearsals do not generate public events. A title or schedule edit cannot
re-trigger a previously observed competition event. A pending notification
captures its event values; already sent notifications are not retractable.

Cup and season rules start disabled until the owner chooses their text and
enables delivery. Social rules are enabled by default and can be disabled by the
owner. These are persisted notification preferences, not a feature flag or new
deployment switch. Challenge and reply notifications prefix the saved title
with the registered challenger name and the saved body with the validated track
name, including
previously configured rules. The owner preview uses example names. New jobs
capture the committed inbox metadata without a second database lookup; existing
queued or sent jobs are unchanged. These player-visible names are part of the
rendered notification, including device notification previews and owner history
(subject to the existing 90-day job retention). Manual messages may be scheduled
and cancelled while pending; review the delivery status in the admin. Push messages never include
target account IDs or private account/reward details.

## Notification taps and game navigation

A push is a navigation hint, not a new entitlement. The existing event identity
and occurrence time determine the optional FCM `targetId`: the canonical inbox
message ID for social messages, snapshot week for Cups, or season ID. Manual
messages carry no target. Existing queued jobs need no migration.

| Notification | Destination |
| --- | --- |
| Challenge received (including replies) | The authenticated challenge's race preparation; never starts the race automatically |
| Friend request received | Friends → Requests, after resolving the pending inbox message |
| Cup started / ending | Weekly Cup, only while the notified competition is active |
| Season started | The active notified Season Pass |
| Manual announcement or unavailable target | Refreshed Inbox |

Android uses independent, explicit notification intents through a non-exported
activity alias and a one-shot native handoff. The PWA worker retains the latest
tap with local installation consent and wakes the game at its fixed origin; no
account or destination is put in the URL. Both platforms consume the latest tap
once, including cold launches, and recheck the signed-in recipient and account
epoch before using private inbox data. Old messages lacking a target fall back
to the inbox; old Android binaries can only launch the game.

The game queues navigation until account restoration and idle Home, keeping
active races, editor work and other open dialogs intact. A cold notification
launch enters the game after the existing startup checks without requiring the
extra title-screen tap. Social items are looked up with the existing authorized
inbox cursor and challenge revision; the tap cannot bypass download, safety,
expiry or ownership validation. A missing item refreshes the normal inbox.
Actual foreground transitions and explicit taps invalidate the unread badge
cooldown; ordinary navigation retains it, and no notification network work is
scheduled on the race render tick.

## Storage, delivery and privacy

Use the existing TTL-enabled Cosmos `sessions` container, partitioned by
`/id`. Push devices have a distinct kind and a digest-based document ID.
Registration is explicitly opted in, authenticated against the authoritative
player identity and refreshed by the active installation. Account switching
rebinds a token to its current authenticated owner; opt-out revokes the
registration. Device registrations expire after 30 days without refresh.
Account deletion and guest/account archive cleanup remove associated device
registrations with the existing bounded, conditional deletion sweep.

The worker claims delivery using a conditional lease, processes up to 25 recipient IDs per pass with a 20-second work budget, and retries transient failures up to three attempts. This intentionally targets the game's current small audience; a high-volume launch requires a measured scalable fan-out worker before promising rapid delivery to every device. Jobs retain history and deduplication for 90 days after their occurrence.

A provider delivery is an external side effect: a worker crash after FCM accepts
a message but before the durable local checkpoint can cause a retry. Use the
stable event ID for notification collapse/replacement on the installation, and
never advertise strict exactly-once push delivery. Delivery status counts
provider acceptance, not whether the person saw the notification. Expired
events are not replayed as stale reminders; an unavailable provider is visible in
Admin and must not be reported as successful delivery.

The worker's business deadline and FCM message lifetime are independent. FCM
accepts a maximum lifetime of 28 days (2,419,200 seconds) on Android and Web.
Clamp the remaining message lifetime at that boundary; do not shorten the
30-day friend-request or 90-day challenge inbox deadline, or the job's Cosmos
history retention. This prevents fresh social notifications from submitting an
invalid TTL.

If a friend request or challenge succeeded but there is no push job, check
**Runtime exceptions** for `Friend notification enqueue failed.` or
`Challenge notification enqueue failed.` on the original request. Friend
requests use the relationship returned by the transaction without a second
database lookup. A failed enqueue leaves the social action committed. Delivery
can be missed if the job was never created.

Recent push jobs retain a bounded list of allowlisted provider failure codes
(for example `UNREGISTERED` or `INVALID_ARGUMENT`) and show them in the Admin
notification history. This explains per-device delivery failures that do not
raise an API exception and therefore do not appear in the general incident or
health views. Raw provider response bodies, registration tokens and account IDs
must not be stored or displayed. Prefer the provider-specific error code over
the generic status when both are known. Exhausted retries retain the last
allowlisted cause alongside `RETRY_EXHAUSTED`; recovered retries do not report
a terminal failure. A private job that completes without an eligible device
shows `NO_ELIGIBLE_DEVICES`, and a job expired by the worker shows `JOB_EXPIRED`.
For recipient-scoped social jobs, a sender mismatch or platform-specific push
credential rejection is recorded for that device, without deleting its
registration or preventing another eligible installation from receiving the
challenge. Generic request/authorization rejections still stop the job, as do
all permanent rejections on public broadcasts. Older documents without the
diagnostic field remain readable. Unknown diagnostic values are omitted at the API
and Admin boundaries rather than breaking notification management.

No raw token, service credential or target player ID belongs in operator
responses or routine logs. Android requests system notification permission once on the first authenticated, foreground home-screen visit after game entry. Already permitted Android installations register automatically. A persistent installation marker prevents repeated prompts after denial or explicit opt-out. Browser permission still requires an explicit gesture. Never request permission during a race. Send only to registered installations.
Both Android and the browser service worker check the local opt-in state before displaying a received data message. The browser stores only installation consent (owner and messaging token), not its volatile authentication credentials. Closing a browser does not revoke consent for public broadcasts; explicit sign-out/opt-out and an account switch do.

## Firebase and Azure setup

1. Create a Firebase project and register Android application
   `io.trackforge.app` (the same package used by sideload and Play builds).
   Enable Firebase Cloud Messaging API (HTTP v1). Firebase Auth, Firestore and
   Firebase Hosting are not needed.
2. Download the Android client configuration `google-services.json`. It
   contains public application identifiers, not the server credential.
   Set GitHub Actions repository variable `TRACKFORGE_FIREBASE_CONFIG_JSON`
   to the JSON content for compatible Android builds.
3. Create a least-privileged service account permitted to send FCM messages in
   that project. Store its service-account JSON directly in the Azure Function
   App secret setting `TRACKFORGE_FCM_SERVICE_ACCOUNT_JSON` (never in GitHub,
   frontend variables, the client config, issue text or chat). The FCM adapter
   uses scoped Google OAuth credentials from this setting.
4. In the same Firebase project, register a web app and generate a Web Push certificate (VAPID key). Set GitHub Actions repository variables `TRACKFORGE_FIREBASE_WEB_CONFIG_JSON` to the public Firebase web app JSON and `TRACKFORGE_FIREBASE_VAPID_KEY` to the public key. Only the exact secure top-level `https://wheeligans.whatfees.ca` origin can register; the itch iframe and native WebViews cannot register browser push. The service worker and manifest do not intercept gameplay requests or cache the release. The Firebase JavaScript SDK is pinned, loaded on demand, and allowed by a narrowly scoped browser CSP; access is limited to the versioned SDK path and messaging registration/installation endpoints.
5. Confirm the existing Cosmos sessions TTL setting is enabled. Deploy the
   compatible API first, then build/install the compatible APK or AAB. The
   default build remains possible without client configuration, but that build
   cannot register for push.
6. Start with test accounts and a non-production Firebase project/API. Accept
   Android notifications on first authenticated home entry, verify receipt with the app
   backgrounded and closed, disable them and verify no further display.
   Verify web/PWA opt-in from an explicit gesture, a foreground and background service worker message, and closed-tab delivery on supported browsers; iOS requires an installed Home Screen app and a browser/OS combination supporting Web Push. Verify account switching, expiry, token refresh, sign-out and deletion.
   Only then configure and enable the production event rules.

The three client repository variables contain public app configuration only. The only private messaging credential is the Azure service-account setting. PWA support depends on secure-context service worker access, notification permission, the browser Push API and FCM SDK browser support; unsupported clients do not attempt registration.

## Verification and rollout

Focused API tests cover scheduled-event boundaries, reschedules, stable event
IDs, independent source failures, producer/worker contracts and device
registration. The existing account deletion integration test covers removing
owned registrations while preserving unrelated accounts. Admin and player
component tests cover configuration, permission and lifecycle contracts; no
new Playwright suite is required. Run the existing full standards and CI gates
before readiness. Android and PWA delivery require real configured device/browser tests.

Rollback can disable the persisted automatic rules and cancel pending campaigns;
it cannot undo already accepted notifications. Reverting the application and
API code leaves only bounded TTL-limited notification and device documents plus
owner configuration. Do not remove the account deletion support while live
push-device documents remain. No progression, physics, historical Cup or reward
records are migrated.
