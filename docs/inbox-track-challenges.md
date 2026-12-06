# Private track challenges

Extension to docs/inbox.md: typed direct challenges, not free-text messaging.

Share a saved track with your own local ghost from the existing Share flow by selecting an accepted friend. No public marketplace publication is required. The recipient identity is resolved server-side. The fixed message "Try to beat my score!" includes sender, track name, target time and a signed revision. The recipient opens existing Ghost Race setup, verifies the revision and saves or reuses the imported track. The sender's replay and lap count are used; the race does not start automatically. This is a casual challenge, not a verified ranked result or reward.

Authenticated POST /trackforge/inbox/challenges sends; GET /trackforge/inbox/challenges/{messageId} downloads from the authenticated recipient partition; POST on the message route blocks or reports the sender. Metadata is projected only with v=2&challenges=1. Older clients never receive the new event kind. No payload download on Home polling.

Reuse the inbox container, shared track validator, compression limits, community policy and deletion fence. Five sends and five receives per UTC day are enforced with conditional transactional batches. Identical signed bytes to the same recipient on the same day deduplicate; a failed recipient delivery may consume a sender slot. Payloads expire after 90 days; quota and send receipts after two days. Account deletion removes sent and received server copies; already imported tracks remain local.

Track challenges are always available to authenticated accounts when the shared cloud service is enabled. Session and inventory advertise `trackChallengesAllowed: true` for older-backend compatibility; no dedicated flag or Azure configuration is required. Verify CI, two signed-in devices, moderation of private reports, API request rate limiting (including expensive invalid payload attempts) and Cosmos costs before release.
