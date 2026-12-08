# Private track challenges

Extension to docs/inbox.md: typed direct challenges, not free-text messaging.

Share a saved track with your own local ghost from the existing Share flow by selecting an accepted friend. No public marketplace publication is required. The recipient identity is resolved server-side. The fixed message "Try to beat my score!" includes sender, track name, target time and a signed revision. The recipient opens existing Ghost Race setup, verifies the revision and saves or reuses the imported track. The sender's replay and lap count are used; the race does not start automatically. This is a casual challenge, not a verified ranked result or reward.

Authenticated POST /trackforge/inbox/challenges sends; GET /trackforge/inbox/challenges/{messageId} downloads from the authenticated recipient partition; POST on the message route blocks or reports the sender. Metadata is projected only with v=2&challenges=1. Older clients never receive the new event kind. No payload download on Home polling.

Reuse the inbox container, shared track validator, compression limits, community policy and deletion fence. Five sends and five receives per UTC day are enforced with conditional transactional batches. Identical signed bytes to the same recipient on the same day deduplicate; a failed recipient delivery may consume a sender slot. Payloads expire after 90 days; quota and send receipts after two days. Account deletion removes sent and received server copies; already imported tracks remain local.

Track challenges are always available to authenticated accounts when the shared cloud service is enabled. Session and inventory advertise `trackChallengesAllowed: true` for older-backend compatibility; no dedicated flag or Azure configuration is required. Verify CI, two signed-in devices, moderation of private reports, API request rate limiting (including expensive invalid payload attempts) and Cosmos costs before release.

## Winning ghost replies

Opening an inbox challenge binds its exact signed bytes and authenticated inbox message ID to the current client session. A completed ghost race must beat the target by at least 0.0005 seconds, matching the existing tie tolerance, before Send back my time is available. The results screen offers one optional preset reaction (kiss, smile, cry, angry, skull, peace); no free text or recipient picker. The explicit send accepts the linked community rules. Keep signed bytes and the chosen reaction stable on retry; display sending, failure and confirmed delivery on the results screen.

POST on the original message route accepts a reply with the signed completed ghost, current policy version and optional closed reaction ID. The recipient is derived from the original authenticated inbox record, never a client-supplied name. Verify the original signed course, lap count and strictly winning time, then reuse the existing publication validation, friendship, moderation, account deletion and quota checks. Reactions are optional inbox metadata and older clients ignore them. File/Nearby imports without an inbox binding retain their explicit share flow for winning runs. After restarting the app or opening a different inbox challenge, reopen the original inbox message to restore its direct-reply context. No track storage format or feature flag changes.
