# Admin notifications
In **Notifications**, choose **Inbox announcements**. Tap a history row to read the full message, inspect its gift and timestamp, or manage the announcement. Pending sends open automatically. **New announcement** opens a separate composer. **Back to history** returns to the list before sending. If delivery is uncertain, refresh before retrying. The composer keeps the same announcement ID and offers deletion only when the list confirms a matching record.

Compose a plain-text title (100 characters) and body (1000), optionally attach 0–100 random spray cans per recipient, preview the estimated audience and confirm. Blank reward quantity means zero cans. Invalid quantities are identified immediately beneath the field and in the preview. Submit validates all fields, highlights invalid inputs and displays an explicit error summary beside the composer actions; correcting fields clears validation feedback. Failed requests use the same visible error treatment. Send status appears next to the composer actions while it is open. The inbox composer itself does not send OS push notifications or player-to-player messages. The separate [Push notifications view](push-notifications.md) manages FCM delivery and automatic event rules.


The composer may attach a typed live challenge with objective (finish or win), optional required car, target (1–100), duration (1–720 hours), guaranteed paint color and quantity (1–100). Random spray-can gifts and a live challenge are mutually exclusive. The preview uses the shared paint palette and rarity source and does not alter player progression. The default Red Fury challenge is to finish 10 races in the Red car within 72 hours for one guaranteed Super rare Gold can. A sent challenge is immutable when editing; only announcement text changes. Once a send attempt starts, the challenge settings and draft ID stay fixed across retries.

## Audience and delivery
The server snapshots distinct authenticated player subjects with activity in the rolling 90-day window, excluding deletion jobs. Inbox reads record the first verified connection of each UTC day in the existing players partition (up to one day cutoff approximation). Existing progress modification timestamps and live device-session modification timestamps are a migration proxy; expired historical sessions and read-only logins without a record cannot be reconstructed. The preview is an estimate; the audience is recomputed at publication. Membership is frozen in pseudonymous SHA-256 audience chunks of at most 4,000 players. Publication creates a shared announcement only after all chunks exist; a failed attempt cannot expose a partial audience. At 100,000 recipients this is 25 chunk creates plus one shared record, not 100,000 inbox writes. Failed or superseded snapshots expire after 90 days. Account deletion removes membership from chunks. No per-recipient delivery record, background job, new container or flag.

Edit title / message updates only the shared text of a sent, unexpired announcement, guarded against stale edits and concurrent retraction. It does not resend, change the audience, reset read state, modify gifts or extend expiration. The revised text is shown on the next inbox refresh.

Delete for everyone tombstones the shared record and erases its text. The player API filters retracted or incomplete announcements before paging and counting. Audience chunks and per-player read state expire after 90 days and contain no announcement text. Already delivered UI caches refresh on the next inbox refresh; already claimed rewards remain. The original automated inbox events cannot be deleted by this tool. Admin access requires existing Google owner authentication and origin checks on every request.

## Gifts
Recipient claims are verified against their authenticated frozen audience membership and an active broadcast. Existing paint rarity/featured-car rules select random cans server-side. The inbox-gift ledger transaction and inventory projection commit atomically in the players partition with a stable receipt ID, so retried claims do not grant twice. Retraction prevents subsequent authorizations; a claim already authorized may finish. No client-supplied quantity or color is trusted. Gift receipts are audited in wallet replay but excluded from quest drop statistics. Player inbox protocol v2 adds the new typed announcement; legacy inbox requests exclude broadcasts. Older clients require an upgrade to display the new gift transaction type in wallet history.

## Verification
Verify owner/non-owner access, historical audience approximation, recipient deduplication, publication retry and incomplete snapshot isolation, retraction, expiry, account deletion, simultaneous claim and retry, ledger reconciliation and admin/player UI. No production messages sent or Azure settings changed as part of this PR.

## Timed race challenges

In Notifications, choose a challenge, enter a title and description, then select a race objective (finish or win), a car or any car, a target of 1–100 races and a duration of 1–720 hours. Select 1–100 cans of one exact paint. The challenge replaces the immediate gift for this announcement. Check the audience and reward in preview before publishing.

For Red Fury, choose Finish, Red, 10 races, 72 hours and one Gold can. Gold is the Red car's Super rare paint. The paint named Red belongs to a different car. Previewing a challenge does not publish it.

Publishing starts one shared window for the frozen audience. Players can progress through Quests without opening the inbox. After racing ends, players who reached the target have another 48 hours to claim. A new publication has a new identity and a separate reward, so avoid republishing to retry an uncertain send.

### Verification before a live send

Use test accounts in a non-production environment. Verify an excluded account sees no event, a Blue finish leaves Red Fury unchanged, and a Red finish updates the count. Retry the same activity and confirm it only counted once. After ten finishes, claim from two devices and check the combined inventory increase is one Gold can. Verify a late race cannot increase progress and a completed reward expires after the grace period.

The server checks audience membership, activity receipts, time and reward eligibility. Casual race results remain client-reported under the existing quest trust model. Use these challenges for cosmetic rewards.

### Connectivity and retries

Players need an online account for live challenge progress. The casual activity queue discards unsynced activity from earlier UTC days. A race awaiting synchronization at UTC midnight can therefore miss credit even if a multi-day challenge remains open.

The claim deadline applies to new awards. Retrying a successful claim retrieves its original paint receipt even after the expired event has been removed from active progress. It does not grant another can.
