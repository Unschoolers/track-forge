# Authentication and stable player identity

## Foundation and compatibility contract

Credential verification, Track Forge player identity, and the game session are
separate concerns. A verified provider identity is scoped to its provider; the
identity resolver maps it to the authoritative **player ID**. The game uses that
player ID and its Track Forge session, not the provider's email or credential.

- Google is the only implemented registered sign-in provider. Existing Google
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
  player IDs. This foundation requires no Cosmos migration, new feature flag,
  account replacement, credential storage change or production configuration.
- The application client consumes a provider-neutral authentication port. The
  Google credential acquisition and exchange stay within the infrastructure
  adapter; reconnect and request ownership checks still use the server player ID.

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

## Next slices: passwordless email OTP

Email OTP is the agreed next sign-in provider, not a second factor and not
Google authentication. Authenticator-app codes (TOTP) can be considered
separately for MFA after a primary authenticator. Neither is enabled by this
foundation.

1. **Challenge and delivery.** Design a bounded, durable challenge repository
   with a separate email delivery port. Use an opaque challenge ID and
   cryptographically random, short-lived codes; keep a server-keyed digest,
   never a plain code or an unkeyed low-entropy hash. Start with a proposed 5–10
   minute lifetime, five attempts and a 60-second resend cooldown. Enforce
   limits per address, challenge, IP and service-wide, with generic public
   responses that do not reveal account existence. Resending invalidates the
   earlier challenge. Atomic verification/consumption and idempotent retry
   semantics must prevent parallel redemption, replay and duplicate accounts.
   Keep codes and credential material out of logs. Test abuse controls and
   delivery failures using a fake clock and mail adapter before real delivery.
2. **Binding and session.** Add email verification as a provider adapter. Define
   an explicit conservative address canonicalization policy (no automatic alias
   stripping) and namespace provider bindings. Allocate opaque stable player IDs
   for newly registered players; do not use raw email addresses as partition
   keys. Preserve the existing Google adapter and its binding records. Only a
   verified, consumed challenge can resolve or create an email binding; sessions
   are issued through the existing Track Forge session authority. Design binding
   creation, session revocation and account deletion for retries and failures
   before enabling any new provider.
3. **Login and secure account UX.** Add an email entry/code flow in the shared
   mobile-first sign-in UI, using existing design primitives, with resend and
   recovery guidance. Provide a separately reviewed web session-storage and
   origin policy for itch.io embedding; don't assume third-party cookies or
   browser storage are suitable secure guest recovery mechanisms. No Google SDK
   should be required by the web email provider.
4. **Explicit linking and account choice.** Authenticate both the current account
   and the new credential. An identity linked to an existing player is a
   conflict, not an automatic merge based on matching email. If a user chooses
   between guest and registered data, show XP, cans, and legendary ownership and
   require an explicit confirmation. Design and test a fenced ownership transfer,
   session revocation, archival/expiry and rollback before offering replacement.
   Never discard an existing player's history implicitly.

## Validation and release

Keep the existing provider paths green, including legacy unbound Google users,
linked guest IDs, failed or stale link requests, session refresh/revocation,
account deletion and guest inactivity cleanup. Future OTP work additionally needs
challenge replay, parallel attempts, expiry, rate-limit, alias/collision,
delivery outage and cross-device tests. Email delivery and a real browser/device
sign-in test are required before enabling OTP. The foundation is reversible as
code only; there are no data changes to undo.

Security references: [OWASP MFA guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html),
[OWASP recovery token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html),
and [NIST SP 800-63B-4](https://pages.nist.gov/800-63-4/sp800-63b.html).
Email OTP provides mailbox-based passwordless convenience, not NIST-aligned
high-assurance out-of-band authentication. Evaluate stronger authenticators
separately for sensitive operations.
