# Guest implementation checkpoint — 2026-12-19

This draft contains guest infrastructure and component-level UX. It is not yet an end-to-end release. No feature flag, live data migration, production cleanup, or deployment has been performed.

## Integrated foundations
- Preserve all existing numeric Google player IDs and registered progress. No automatic merges with pre-existing Google accounts.
- Separate durable guest identity, acquisition/recovery, bounded admission, conditional activity and cleanup claims, tombstones, shared owner validation, and registered-only capability gates.
- Guest-only inactivity worker and conservative 30-day-plus-one-hour cutoff. Worker and acquisition route are not registered with public/timer entry points.
- Typed account-kind client compatibility, credential preparation, initial-only profile, reusable Liquid Glass lock prompt, and optional welcome presentation. Guest startup and secure linking are not wired to the actual client transport.

## Remaining release blockers
1. Establish a single authoritative Google-subject reservation used by every verified sign-in, device exchange, existing session and account deletion path. Read-only footprint audit is advisory, not admission proof. An ownerless legacy ghost cannot be assigned or ignored without evidence. Existing Google players must continue to use their original owner partition; unresolved collisions fail closed without overwriting guest or registered progress.
2. Implement retryable binding/compensation across partitions, explicit existing-account conflict UX, and deletion semantics for linked accounts; validate failure/retry and races in fixtures before activating public guest acquisition.
3. Implement native atomic credential storage, guest acquisition transport and secure-link transport. Wire optional welcome/prompt callbacks and verify actual online guest progression, restoration, upgrade and cancellation. Web storage/origin security requires independent verification before itch.io guest rollout.
4. Wire cleanup timer only after full lifecycle compatibility and bounded dry-run verification; test concurrent guest writes, linking, and cleanup on the integrated path. Never run production cleanup from CI.
5. Full application integration and APK smoke tests; no merge until reviewed.

The draft must remain unmerged and cannot be described as release-ready. The separate experimental linking branch is not included because its admission contract has not passed safety review.
