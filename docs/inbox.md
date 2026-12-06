# Automated player inbox

## Contract
The inbox is an authenticated event feed, not a messaging or reward-grant API. Version 1 supports committed quest paint receipts and finalized weekly racer card awards. The server projects durable events on each inbox read; stable IDs combine the canonical event timestamp and a hash of its type and source identity. Reading the feed does not create message rows. Only marking a message read persists state; conditional creation never overwrites read state. Existing eligible events up to 90 days old are included. Owner announcements use the same typed projection with frozen audience snapshots; see admin-announcements.md. No arbitrary links, commands or player messages.

The shared discriminated InboxEvent union carries only the data required to render the event. The client derives local InboxAction destinations (Garage or racer card collection). Future record, track milestone and season event producers must have independently verified sources, stable identities, typed payloads and explicit navigation. Opening a message never grants a reward; an explicit server-authorized gift claim is separate.

## Provisioning and activation
- Existing Cosmos database: trackforge-prod; container: inbox; partition: /userId; TTL enabled, no default (-1); default indexing. Individual messages expire 90 days after the event, and marking read recalculates remaining TTL because Cosmos TTL is relative to last modification.
- No new service or identity. Verify the existing API managed identity's container access. The protected synthetic item probe always includes inbox.
- Deploy the container before this API version: account deletion always purges inbox, even if the cloud service is unavailable. Deletion stage appended so persisted checkpoint indices remain valid.
- Inbox is available by default whenever the existing cloud service is enabled. No separate feature flag. Session/inventory always advertise inboxAllowed on successful authenticated responses, for compatibility with older backends and APKs.
- GET /trackforge/inbox supports the exclusive before cursor, 20 rows newest first, unread saturated at eight. POST accepts only an ID and marks read idempotently with an ETag. Both derive the user partition from verified authentication and respect the account deletion fence.

## UI and cost
Home envelope uses the shared glass header control, and the modal uses createModalFrame. The repeated list is dense content, not individual optical lenses. The badge is 8+ for eight or more. Refresh on Home entry, return to foreground, connectivity and every five minutes while idle at Home; cancel pending work on navigation, background and account switch. Inbox open is an explicit user request. No polling during editor or race. The projection reads the recipient partition, recent reward receipts and matching shared announcement membership. Pagination and unread count are calculated from the same bounded 90-day projection. No delivery writes; presence tracking is separate and limited to one write per UTC day. Measure RU and p95 on populated accounts and large audience snapshots before scaling.

## Validation
Verify API and frontend CI, account isolation and deletion, cross-device read state, stable deduplication, expiry, responsive Home and inbox on Android. Confirm the actual Cosmos probe before deployment approval. No production setting or resource changes are part of the PR.

## Mark all as read and claim gifts

The inbox footer offers one explicit action for every retained page, not just loaded rows. It claims outstanding announcement gifts even on already-read messages, then acknowledges unread items. Quest paint and Cup awards are already committed and are never granted again. The client reuses the existing authenticated claim/read endpoints sequentially and stops on failure, cancellation or account change. Successful prior writes remain durable; explicit retry is safe through the same receipt IDs and idempotent read state. Refresh the inbox and badge from the server after completion. No new route, storage schema, reward authority or background operation. Cost is proportional to retained pages and pending messages; each existing mutation may reproject the feed, and each gift refreshes the wallet. A server-side bulk optimization is a separate change if measurements justify it.
