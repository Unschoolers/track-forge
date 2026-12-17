# Player reward and progression history

The Garage History shortcut opens the same read-only screen from Appearance, My paints and Racers. The All filter displays the sources in sections; individual filters show paint, collectibles, or XP and stars. Keep the sections separate when time semantics differ rather than presenting an invented chronological order.

| Source | Authority | Time semantics |
| --- | --- | --- |
| Paint | Existing paginated paint transaction endpoint and ledger | Actual committed timestamp, sequence; recovered quest eligibility remains separate |
| Cup cards | Cloud racer card award, keyed by Cup week | Nominal Cup period, not claimed or delivery time |
| Other avatars and outfits | Canonical cloud ownership and existing earned seasonal avatar metadata | Unknown unless an acquisition record is actually exposed |
| Vintage skin | Cloud vintage ownership and registered skin definition | Acquisition date unavailable |
| Career XP and stars | Committed Career race receipts | Receipt details timestamp when present; at most 32 recent receipts |
| Weekly Cup XP | Committed per-week XP receipt | Cup period; completion amount is replaced by the final recorded total, never added twice |

The new authenticated GET `trackforge/progression-history` projects the current account's stored Career and Cup receipts. It never initializes inventory or grants/reconciles rewards. It does not expose active tickets, player IDs or unrelated race diagnostics. Client decoding rejects invalid and duplicate identities. Existing paint history maintains its cursor and fetches older pages only on demand; both initial reads start when the history screen opens. Collectibles and progression receipt rendering is paged locally. Garage reuse must not cross account ID or account epoch; leaving the history disposes in-flight requests. An unavailable snapshot closes the history, and partial source failures remain visible with retry.

Racer-card-associated outfit ownership is not listed a second time. Legacy ownership and historical entitlement/receipt documents may predate the public progression snapshot; this screen does not query the older internal grant receipt ledger or backfill timestamps. Paint rarity labels describe the current registered palette, not a reconstructed historical drop rate. Do not derive XP grants from current total XP, current Cup rules or race results.

No schema migration, new reward ledger or feature flag is required. Roll back by reverting the UI and additive read endpoint. Existing clients and grant flows are unchanged. Verify the targeted history component, Garage navigation, transport decoder and server projection tests, then standard frontend/backend/UI/dependency gates and mobile visual review.
