# Authentication and stable player identity

## Foundation and compatibility contract

Credential verification, Track Forge player identity, and the game session are
separate concerns. A verified provider identity is scoped to its provider; the
identity resolver maps it to the authoritative **player ID**. The game uses that
player ID and its Track Forge session, not the provider's email or credential.

- Google and passwordless email are registered sign-in providers. Existing Google
  token verification, Android/Windows Credential Manager bridges, device-session
  protocol, endpoint payloads, binding records and numeric player IDs are
  retained. The Google admin allowlist remains a separate authorization boundary.
- A guest that secures its account retains its `guest_...` player ID. Account
  kind is resolved from authoritative state, not inferred from that prefix.
  Only unregistered guests expire after 30 days without activity. Registered
  accounts (including upgraded guests) do not expire under guest cleanup.
- Provider proofs must come from server verification, never a client-supplied
  subject or an email claim alone. Sign-in, guest linking, and account deletion
  resolve the same authoritative identity, including existing binding fences.
- XP, cans, rewards, ghosts, cups and race proofs stay under their current
  player IDs. Email adds no Cosmos migration or new feature flag; its server-only configuration
  is documented below.
- The application client consumes a provider-neutral authentication port. The
  Google credential acquisition and exchange stay within the infrastructure
  adapter; reconnect and request ownership checks still use the server player ID.

## Sign-out and recovery

Repeated sign-out requests share one cleanup. Wait for notification and
credential cleanup to finish before starting another sign-in. An early
verification attempt leaves the email code unused. If the device fails to
remove the remembered account, the client reports the failure and blocks
automatic restoration for the running session. Retry sign-out before
restarting the app on a shared device.

## Account creation abuse policy

Before reserving a new guest or registered provider owner, run the same
provider-neutral creation policy. Existing durable owners, device-session
refresh, and linking a verified provider to an existing guest do not consume
new-account quota. Keep the existing guest request admission as independent
protection against anonymous recovery floods. Historical numeric Google owners
with an existing player progress document are grandfathered; a subject without
a binding or progress is treated as a new reservation.

| Scope | Default quota |
| --- | --- |
| Network (IPv4 address or IPv6 /64) | 10 new-owner reservations / hour |
| Installation hint | 3 / day and 5 / 30 days |
| All providers, service-wide | 100 / hour |

Use `rate-limiter-flexible` for the fixed-window admission decision, with a
Cosmos adapter for conditional writes and item TTL in the existing `sessions`
container (partition key `/id`, per-item TTL enabled). Windows start at the
first admitted attempt for each key, not calendar boundaries, and do not slide.
Store only bounded, server-keyed hashes of scope and candidate; never persist
raw IPs, installation IDs, provider subjects or OTP credentials in limiter
records. Known candidates are idempotent within each installation window; network and
global retry receipts also bind the network and installation signal, so rotating
hints does not create unlimited long-lived counter records. Network admission
precedes global admission, which precedes installation admission. A multi-scope
reservation is conservative: if a later scope denies creation or a subsequent
identity write fails, earlier charges are not refunded. Storage errors fail
closed for new creations. Normal authentication remains available. The
installation hint is resettable and spoofable; it is not device attestation.

The direct Azure App Service ingress supplies the overwritten `Client-IP`
header. Ignore arbitrary forwarded headers. Unavailable/invalid addresses share
one fallback quota rather than bypassing protection. If adding a reverse proxy
later (NGINX, Front Door or similar), restrict access to the origin and revisit
the trusted peer-address contract before deploying it. Proxy request throttling
complements rather than replaces creation quotas; the proxy cannot determine
whether a sign-in creates a new player. Existing request telemetry exposes
429 responses; avoid logging identifiers.

### Operator settings and caching

The owner can read and change the four limits in the Admin **Incidents &
Health** screen. Defaults apply until the first save. One versioned document,
`account-creation-policy-v1`, in `sessions` persists the rules with item
TTL `-1` (never expires); no other database or feature flag is needed.
Only the authorized Admin owner can save, with integer limits between 1 and
1,000, daily no higher than monthly, network no higher than global, and a
required expected revision. Concurrent or stale edits return 409; refresh
before retrying. Window lengths are fixed and counter keys do not include
the maximum, so editing a threshold does not restart quotas.

Only the rules are cached per process for 30 seconds. Admin reads are fresh;
a successful save updates the local cache, and other instances may continue
using the previous revision until their cache expires. A failed refresh is
not silently ignored and blocks new creations rather than using expired
settings. Counters are always read/written through Cosmos, never cached in
process memory. Raising a limit permits additional reservations within the
current window; lowering it prevents further ones once the refreshed limit
is reached. The privacy key remains exclusively in Azure Function settings.

### Rollout

- Before deploying this backend, set `TRACKFORGE_ACCOUNT_CREATION_KEY` to a
  secret 32-byte cryptographically random key encoded as 64 lowercase hex
  characters in Function App settings (do not commit the key). Missing or
  malformed configuration denies new owners with 503. Verify the key is stable
  across replicas and deployment slots handling the same database; rotation
  resets quotas. No feature flag or new Azure resource is required.
- Confirm the `sessions` container's per-item TTL is enabled, and verify the
  direct Azure ingress overwrites `Client-IP` for an actual request. Verify
  new-account, existing sign-in, guest recovery and rejected attempts on the API.
- Deploy backend CORS support for `X-TrackForge-Installation` before releasing
  clients that send it. Older clients remain supported by network/global quotas.
- No account data is migrated. Reverting the code leaves short-lived
  limiter records that expire automatically and the one persisted policy document,
  which may be retained for a future rollout. Play Integrity, Turnstile, OTP
  delivery/verification and additional social/reward abuse policies remain
  separate follow-up slices requiring review.

## Passwordless email OTP

### Transactional email adapter (Mailtrap)

Server-only delivery uses the Mailtrap Node SDK behind the `EmailSender` port.
Configure the live transactional sending domain and its DNS records in Mailtrap,
then save these Function App settings (not frontend settings or GitHub secrets):

- `TRACKFORGE_MAILTRAP_API_TOKEN`: a sending-only token for the verified domain.
- `TRACKFORGE_OTP_FROM_EMAIL`: `hello@trackforge.whatfees.ca` or another sender on
  the verified sending domain.
- `TRACKFORGE_EMAIL_OTP_KEY`: 32 random bytes as 64 lowercase hexadecimal
  characters. Keep this key stable across replicas and deployments; changing it
  changes the derived email identity and prevents existing email users from
  reconnecting. Do not regenerate it as part of routine secret rotation.

For local work, provide these values in your ignored `local.settings.json` or
process environment. Never commit the actual token. Configuration is validated
when the sender is created, so existing Google sign-in does not require Mailtrap.
The adapter uses caller-supplied recipients and message text, never a hardcoded
test recipient. It returns generic delivery errors without exposing provider
responses or message contents. Use [Mailtrap email logs](https://mailtrap.io/sending/email_logs)
to inspect delivery after an explicit smoke test; no live email is sent by CI.

Email OTP is an alternative sign-in provider, not MFA. Track Forge sends a
cryptographically random six-digit code with a ten-minute lifetime. The
challenge uses a keyed digest rather than a raw email address or plain code;
Cosmos conditional writes in the existing sessions container enforce one
redemption, five attempts, and expiry. Resend after 60 seconds supersedes the
prior challenge. Delivery failure invalidates that challenge. Rate limits use
the existing durable limiter (five sends per address per hour, twenty per
network per hour, and a service-wide 100 per fixed 24-hour window; verification
also has network and global limits). No mail address or code is logged by the
application. Mailtrap still enforces its own quotas.

New registered email owners use opaque stable player IDs; existing guest IDs
and all their gameplay data survive an explicit secure-account link. Address
canonicalization trims and lowercases without stripping dots or plus aliases.
Google and email credentials remain independently scoped: matching email
addresses do not imply shared identity. An email credential already associated
with another profile cannot replace the current guest; sign in after leaving
the guest profile instead. The Google profile-choice workflow is unchanged.
Account creation uses the shared provider-neutral admission policy. Existing
email accounts reconnect with a fresh verified code and the expected owner ID;
device sessions use existing refresh and revocation contracts. Account deletion
retires email bindings permanently as with linked Google accounts.

The native login, secure-account and reconnect flows use the existing protected
session storage. The public deletion website supports existing-only email
verification.

The in-game email dialog mounts inside the app material hierarchy, outside the
re-rendered screen root, and keeps the form scrollable within the visible
keyboard viewport. Android Back dismisses only the active dialog; a pending
request cannot be dismissed. The numeric code field retains paste and
one-time-code autocomplete, without automatically opening the keyboard.

## Browser play and email sign-in

The itch.io game works offline after loading. **Play online** is available
when choosing a player name and under **Options → Profile**. It opens
[Wheeligans](https://wheeligans.whatfees.ca) in a separate tab without an
opener. The shared itch.io frame cannot access the sign-in session. Each
origin keeps its own local saves. Opening the link does not transfer progress.

Only a top-level HTTPS page at the exact origin in `config/browser-game.json`
with a release identity offers email sign-in. The browser holds session
credentials in page memory. Reloading or closing the tab requires a new
code. Signing in enables private sync of tracks, records and ghosts when the
account supports backups. The first pass runs automatically at Home. On a
shared browser, a different account must confirm **Enable sync** in Profile
before sharing the previous player's local library. Players can disable
automatic sync in Diagnostics. Native credential storage is unchanged.

### Publishing the browser build

Dispatch **Frontend** once on `main` to publish the game on Azure and itch.io
alongside the Android and Windows release. Both browser jobs reuse the same
production artifact after the mobile, production smoke and lane checks
pass. They run independently of one another and native packaging.

`deploy-itch` verifies the pinned Butler download and publishes to
`unschoolers/wheeligans:html5`. The `itch-production` environment allows
only the `main` branch. Its `BUTLER_API_KEY` secret supplies the
[Butler login](https://itch.io/docs/butler/login.html) to the upload step.
The job waits for any pending build, skips an equal or newer version, and
verifies the completed build ID and version. If this job fails, check the
channel and rerun the failed job. It uses the original artifact's version.
The offline game does not gate the API minimum. Check **Play online** on
[itch.io](https://unschoolers.itch.io/wheeligans) after release.

For `deploy-web`, the existing `azure-prod` identity
reads the deployment key at runtime using `Microsoft.Web/staticSites/Read`
and `Microsoft.Web/staticSites/listsecrets/action` scoped to `wheeligans-play`.
No deployment key belongs in the repository. The job checks the release
stamp, HTML and security policy at the custom address before the API
minimum can advance. PRs and routine pushes cannot deploy the game.

For the initial Azure setup only, follow these steps.

1. Use the checkout and run number and attempt from a verified Frontend run.
   Set `VITE_TRACKFORGE_UPDATE_CHANNEL=production`, `VITE_TRACKFORGE_BUILD_RUN`
   and `VITE_TRACKFORGE_BUILD_ATTEMPT`. Run `npm run build`. Vite uses
   relative asset paths so the same game works in a nested itch.io frame.
   Browser sign-in shares the GitHub minimum build with native releases.
   Publish a compatible web build before raising `TRACKFORGE_MIN_GITHUB_BUILD`
   or the API will return HTTP 426 to older browser clients.
2. Only for a new site without a release stamp, put `wheeligans-release.json`
   in a copy of `dist/` with string fields `version` (run.attempt) and
   `commit` (full source SHA). Deploy the copy with `config/staticwebapp.config.json` at its
   root to the **wheeligans-play** Azure Static Web App (Free plan) using
   `swa deploy <copy> --env production`. Supply the deployment token through
   the environment. Keep the Azure headers and stamp out of the itch.io upload.
3. Check HTTPS and the sign-in screen on the custom domain. Both Function
   App CORS and `TRACKFORGE_ALLOWED_ORIGINS` must include the exact custom
   origin alongside the native origins. Keep the shared itch.io origin and
   the generated Azure hostname out of both lists. Confirm the email
   endpoint accepts the custom origin and rejects the shared one.

To roll back after promotion, release the previous working code with a
new build number. Remove the custom origin from both API lists before
retiring the host or changing ownership of the DNS record.

## Explicit guest / registered profile choice

A guest with a separately verified sign-in credential may discover another
registered player. The link route returns both server-owned summaries (lifetime
XP, available cans, legendary cosmetics and cards, revision and player ID).
The UI recommends the higher XP profile, preferring the existing registered
profile on a tie. A tap changes the selection; a separate confirmation sends
that choice and comparison. The original provider credential remains in memory
and is scoped to the guest session. The server re-verifies both proofs and
returns a new comparison rather than applying an outdated one. Sign-in alone
never authorizes replacement.

Choosing the existing account issues its registered session and leaves the
unregistered guest subject to the ordinary inactivity rule. Choosing the guest
keeps its stable player ID, archives the incumbent profile behind a durable
owner fence and moves the verified provider binding. Neither path transfers
XP, cans, items, race proofs or saved tracks between player partitions. A
displaced registered profile is scheduled for permanent erasure after a separate
30-day retention period. The period cannot start before its replacement is
committed. Its old sessions stay fenced during retention. This is not an
inactivity rule and does not expire an ordinary registered account. There is
no self-service restore. A request to delete the current account must not
interfere with scheduled erasure of displaced profiles.

The replacement is a retriable multi-partition state machine, not a Cosmos
cross-partition transaction. Conditional binding transitions fence incumbent
sessions, reserve the target, then make archival and final binding activation
retryable. The old owner has a create-only marker at the account-deletion
fence address; archival invalidates its progress ETag and (for registered
former guests) its active identity. Only matching committed provider bindings
admit registered guest-derived sessions. A dedicated archive cleanup path
uses the existing bounded, checkpointed account purge, preserving the provider
binding and a durable fence for the displaced owner. If interrupted, the same
verified provider can resume the durable intent; ambiguous conflicts fail closed and need reconciliation.
Never revert a binding while another attempt may have archived its old owner.
No change is needed for existing accounts that do not select replacement.

The cleanup schedule is not a Cosmos document TTL: deleting a fence before
owner data are fully purged would allow stale writes and could resurrect an old
profile. The worker must prove the replacement committed, erase only the
displaced stable owner, and retain a minimal fence after both cleanup sweeps.
The 30-day period starts when the cleanup worker observes durable proof of
the committed transfer. It is a minimum retention interval; timer queue
delays, outages and the existing second-pass safety window can delay completed
erasure. The purged marker keeps only its routing/fence fields and a subject
fingerprint; an archived guest-derived identity is reduced to a permanent
non-sign-in tombstone without the raw provider subject. A later
replacement or deletion of the selected account must not stop earlier
displaced accounts from being erased. Historical records whose owner cannot
be established without guessing remain outside automated erasure.

**Cup eligibility.** Replacing a profile that already entered the current
Cup must not give the same provider two competitive entries. The selected
profile is eligible for competition again in the next Cup; a profile that had
not entered remains eligible. Practice and read-only standings remain
available. A validated competitive entry request reserves participation before
its result is committed, so uncertain or interrupted entry requests cannot
permit a second profile to join that week. The binding stores only the latest
competitive week and owner; older requests cannot overwrite a newer claim. The old result is not transferred to the new profile, and its
placement is not recomputed just because of account replacement. Normal
erasure later removes or anonymizes its personal results.

**Release and rollback:** old APIs do not understand the new replacement
states. Do not deploy an older API after any replacement has been committed;
roll forward or explicitly reconcile affected bindings and archive markers.
Validate on synthetic users and physical devices before deployment, including
interruption, stale comparison, competing confirms, revocation and deletion
races. No production mutation or data migration is part of this PR.

## Validation and release

Keep the existing provider paths green, including legacy unbound Google users,
linked guest IDs, failed or stale link requests, session refresh/revocation,
account deletion and guest inactivity cleanup. OTP verification additionally covers challenge replay, parallel attempts, expiry,
rate limits, alias/collision and delivery failure. Before production rollout,
verify delivery using a synthetic mailbox and test native sign-in, guest
upgrade, reconnect and deletion on a physical device. Once email identities
exist, roll forward rather than deploying an API that cannot resolve them.

Security references: [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html),
[OWASP recovery token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html),
and [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html).
Email OTP provides mailbox-based passwordless convenience, not NIST-aligned
high-assurance out-of-band authentication. Evaluate stronger authenticators
separately for sensitive operations.
