# Player reward and progression history

The dedicated Collection presents owned racer cards together in one gallery, accessed through Profile, Cup or inbox. Historical car identifiers remain internal to current card ownership; the gallery does not group cards by car. The Garage History shortcut opens the same read-only screen from Appearance, My paints and Racers. The All filter displays the sources in sections; individual filters show paint, collectibles, or XP and stars. Keep the sections separate when time semantics differ rather than presenting an invented chronological order.

| Source | Authority | Time semantics |
| --- | --- | --- |
| Paint | Existing paginated paint transaction endpoint and ledger | Actual committed timestamp, sequence; recovered quest eligibility remains separate |
| Cup cards | Cloud racer card award, keyed by Cup week | Nominal Cup period, not claimed or delivery time |
| Other avatars and outfits | Canonical cloud ownership and completed seasonal quest metadata | Event ID where recorded; acquisition date unavailable |
| Retired participation grants | Existing committed `reward-grant` documents in the player's partition | Exact `grantedAt`; history only, never equip permission |
| Vintage skin | Cloud vintage ownership and a uniquely verified qualifying Cup award, when available | Cup period, not a grant timestamp |
| Career XP and stars | Committed Career race receipts | Receipt details timestamp when present; at most 32 recent receipts |
| Weekly Cup XP | Committed per-week XP receipt | Cup period; completion amount is replaced by the final recorded total, never added twice |

The new authenticated GET `trackforge/progression-history` projects the current account's stored Career, Cup and legacy collectible receipts. It never initializes inventory or grants/reconciles rewards. It does not expose active tickets, player IDs or unrelated race diagnostics. Client decoding rejects invalid and duplicate identities. Existing paint history maintains its cursor and fetches older pages only on demand; both initial reads start when the history screen opens. Collectibles and progression receipt rendering is paged locally. A committed account revision refreshes the open view without changing its filter or expanded local page count; old requests are aborted and overlapping paint pages are retained. A gap in paint sequence restarts from the new head to avoid a misleading incomplete ledger. Garage reuse must not cross account ID or account epoch; leaving the history disposes in-flight requests. An unavailable snapshot closes the history, and partial source failures remain visible with retry. Collectibles and XP share receipt-request feedback and retry, even when either filter is selected; the independent Paint filter hides that feedback.

Racer-card-associated outfit ownership is not listed a second time. Retired participation grants are labeled explicitly as historical and cannot be equipped. The read-only legacy receipt query is partition-scoped and bounded; it does not read pending entitlements or reinstate retired ownership. Vintage Cup attribution requires a single qualifying stored award with the matching published revision or bundled configuration; at most eight eligible awards are examined. Ambiguous and unavailable dates are not inferred. The shared historical Cup XP validator pins the v1 receipt policy; any future schedule must retain prior effective-week policies. Paint rarity labels describe the current registered palette, not a reconstructed historical drop rate. Do not derive XP grants from current total XP, current Cup rules or race results.

No schema migration, new reward ledger or feature flag is required. Roll back by reverting the UI and additive read endpoint. Existing clients and grant flows are unchanged. Verify the targeted history component, Garage navigation, transport decoder and server projection tests, then standard frontend/backend/UI/dependency gates and mobile visual review.

## Shop paint sales

Clients request `GET /api/trackforge/paint-history?v=2` to include Super Rare cans sold for shop coins. Each sale shows the actual can debit by color and the credited coin amount. The paint receipt links to the immutable shop operation in the same player partition. The default response and explicit `v=1` retain the prior receipt types and page across the filtered sequence. Operations audits read the complete sequence. Sales are separate from paint unlocks, lower-rarity conversions, and earned reward distribution.
