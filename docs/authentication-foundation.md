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
