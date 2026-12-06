# Automated player inbox

## Contract
The inbox is an authenticated event feed, not a messaging or reward-grant API. Version 1 supports committed quest paint receipts and finalized weekly racer card awards. The server reconstructs durable events on the first page read; stable IDs combine the canonical event timestamp and a hash of its type and source identity. Conditional creation never overwrites read state. Existing eligible events up to 90 days old are included. No arbitrary text, links, commands, player messages, or admin composer.

The shared discriminated InboxEvent union carries only the data required to render the event. The client derives local InboxAction destinations (Garage or racer card collection). Future record, track milestone and season event producers must have independently verified sources, stable identities, typed payloads and explicit navigation. Opening a message never grants a reward.

## Provisioning and activation
- Existing Cosmos database: trackforge-prod; container: inbox; partition: /userId; TTL enabled, no default (-1); default indexing. Individual messages expire 90 days after the event, and marking read recalculates remaining TTL because Cosmos TTL is relative to last modification.
- No new service or identity. Verify the existing API managed identity's container access. The protected synthetic item probe includes inbox when TRACKFORGE_INBOX_ENABLED=true.
- Deploy the container before this API version: account deletion always purges inbox, including when delivery is disabled. Deletion stage appended so persisted checkpoint indices remain valid.
- TRACKFORGE_INBOX_ENABLED is opt-in. Enable only after backend and container verification, alongside the existing cloud service switch. Session/inventory advertise inboxAllowed to compatible clients. Disable delivery without deleting the container; old APKs ignore the additive capability.
- GET /trackforge/inbox supports the exclusive before cursor, 20 rows newest first, unread saturated at eight. POST accepts only an ID and marks read idempotently with an ETag. Both derive the user partition from verified authentication and respect the account deletion fence.

## UI and cost
Home envelope uses the shared glass header control, and the modal uses createModalFrame. The repeated list is dense content, not individual optical lenses. The badge is 8+ for eight or more. Refresh on Home entry, return to foreground, connectivity and every five minutes while idle at Home; cancel pending work on navigation, background and account switch. Inbox open is an explicit user request. No polling during editor or race. The reconciliation reads only the recipient partition and recent reward receipts; measure RU and p95 on a populated account before scaling. Add a durable incremental source cursor if measured costs warrant it.

## Validation
Verify API and frontend CI, account isolation and deletion, cross-device read state, stable deduplication, expiry, responsive Home and inbox on Android. Confirm the actual Cosmos probe before activation. No production setting or resource changes are part of the PR.
