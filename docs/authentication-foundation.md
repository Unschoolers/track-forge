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
XP, cans, items, race proofs or saved tracks between player partitions. An
archive is not an inactivity deletion job: no automatic permanent erasure of
previously registered accounts is enabled. Recovery of a displaced archive
requires separately authorized operator reconciliation; there is no self-service
restore yet. Normal account deletion for the current profile does not yet
automatically erase historical archives; establish that policy before release.

The replacement is a retriable multi-partition state machine, not a Cosmos
cross-partition transaction. Conditional binding transitions fence incumbent
sessions, reserve the target, then make archival and final binding activation
retryable. The old owner has a create-only marker at the account-deletion
fence address; archival invalidates its progress ETag and (for registered
former guests) its active identity. Only matching committed provider bindings
admit registered guest-derived sessions. The ordinary deletion worker does not
process archive markers. If interrupted, the same verified provider can resume
the durable intent; ambiguous conflicts fail closed and need reconciliation.
Never revert a binding while another attempt may have archived its old owner.
No change is needed for existing accounts that do not select replacement.

**Release and rollback:** old APIs do not understand the new replacement
states. Do not deploy an older API after any replacement has been committed;
roll forward or explicitly reconcile affected bindings and archive markers.
Validate on synthetic users and physical devices before deployment, including
interruption, stale comparison, competing confirms, revocation and deletion
races. No production mutation or data migration is part of this PR.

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
