# Public track market

Track libraries and cloud backups stay private unless a player explicitly publishes a track. Signed-in players can browse published tracks and download them through the same validated import path as file and Nearby sharing. Downloads are separate, read-only originals; Save as creates an editable copy. The library filters personal tracks and imported tracks, including existing shared imports.

All publications use the signed sharing format and pass race-readiness validation. Discover requests both race types by default. Its race type filter applies before pagination. Clients without a `kind` parameter receive only standard races.

Drift tracks carry the lap count and deadline. The publisher must include the input recording from a valid finish as a separate request field. An isolated worker replays the recording against the signed course and rejects incomplete runs, timeouts and invalid inputs. The public copy contains only the signed course. Selecting **Drift** opens Solo setup. These listings are excluded from ranked time trials.

Standard races require a valid signed creator ghost. The publisher's saved ghost is selected using the current race setup when available, then another saved setup for the same track revision. A completed saved ghost remains eligible even if the driver respawned (manually or automatically); recovery cuts and the recorded time are preserved in the signed replay. A track edit changes its race revision, so an old ghost does not satisfy this requirement. The server independently validates the signed import, ghost, and race readiness before making it public.

The API authenticates each request and derives publication ownership from the account, not the creator ID in the file. Only that account can unpublish its listing. The credited creator name in a shared track is attribution, not proof of authorship; the signature proves package integrity, not the author's account identity or that a ghost was driven by a human. Republishing replaces the public snapshot; previously downloaded copies remain in players' libraries. Unpublishing removes the public listing and prevents new downloads without deleting those copies.

Public rows are stored separately from private backups in the existing tracks container. The server uses bounded, compressed payloads and paginated catalog metadata; account deletion also removes the owner's public rows. Public discovery requires an authenticated cloud account and an internet connection. A deployment must release the API and app together; older apps and private backups keep their existing formats. Rollback the UI and API together and avoid exposing public rows through private backup routes.

## API

| Method and route | Purpose |
| --- | --- |
| `GET /api/trackforge/tracks/public?cursor=` | List public metadata pages (25 items); each item includes `isOwner` for the authenticated caller. |
| `POST /api/trackforge/tracks/public` | Publish `{ "localTrackId": "…", "content": "<Track Forge export JSON>" }`; returns listing metadata. |
| `GET /api/trackforge/tracks/public/{trackId}` | Download one currently published, read-only export with its listing metadata. |
| `DELETE /api/trackforge/tracks/public/{trackId}` | Unpublish only the caller's own row. |

## Navigation and publication

Discover public tracks in Home → Discover. Track library and editor menu expose a contextual Publish action for owned, non-seeded tracks. Publishing explicitly confirms public access; unsaved editor changes must be saved first. After a successful publish or update, the dialog returns to the track library or editor menu that opened it. The status query `GET /api/trackforge/tracks/public?localTrackId=...` resolves only the authenticated owner's listing. Private backups belong in Options → Profile, not the track library.

## Community votes

The marketplace supports New and globally ranked Top (net upvotes minus downvotes); neutral legacy listings rank between positive and negative scores. Each authenticated account has at most one reversible vote per publication, cannot vote for its own track, and sends the displayed revision to prevent voting on a stale update. Tapping a selected arrow withdraws the vote. Votes remain through updates; unpublishing then republishing creates a new voting epoch.

Each voting attempt reads publication metadata with its ETag and rechecks visibility and revision. A conditional transaction writes the vote receipt and patches only `score` and `voteEpoch` in the same track partition. Both the metadata projection and the minimal write response exclude compressed track data. Conflicts retry with fresh metadata. Catalog queries only project metadata; account deletion erases votes and subtracts active contributions. Inactive votes are inaccessible from the public listing. The vote endpoint is `POST /api/trackforge/tracks/public/{trackId}/vote` with `{ "revision": "...", "value": -1 | 0 | 1 }`. Listing accepts `sort=top` or `sort=new`.

## Shared track tile layout

Public discovery reuses the Track Garage's two-column grid, track-card identity, environment dot, sampled-centerline SVG renderer and visibility-limited Liquid Glass optics. Voting and download controls replace the local favorite and management actions. The validated server route generates a thumbnail (at most 128 normalized points), included in the catalog metadata projection. Simple previews color each outgoing road segment by its surface: street is near-black, dirt is brown and ice is light blue. New validated catalog thumbnails retain optional sampled surface metadata. Older thumbnails remain readable and use street coloring until the publication is updated; no stored data is migrated. Browsing does not fetch signed payloads or ghosts. Existing publications lacking this optional metadata display a preview-unavailable placeholder until the author updates the publication.

## Search and ownership

The marketplace supports server-side case-insensitive substring search by circuit name or author (`q`, up to 128 characters), before pagination in both New and Top. Changing search or sort starts a new page sequence. Own publications remain visible with their vote totals, but downloading them is forbidden by the API and omitted from the UI. Top retains the indexed ranking phases; production query diagnostics include the operation, status, substatus and activity ID without logging credentials, search text or user data.

Both sort modes and search use at most 25 metadata rows per page. After excluding blocked and moderated rows, one suspension lookup covers all remaining unique creators. Visible tracks from other creators retain individual vote point reads keyed by track and viewer. The response order and cursor come from the original page. Top advances through positive, neutral (including legacy missing scores) and negative phases using Cosmos continuation tokens. Empty SDK pages are resumed without treating a genuine query exception as success. The client replaces the previous page's tiles rather than accumulating the entire catalog in the DOM; Previous/Next keep only cursor history. A ranking refresh after voting restarts at page one. No full catalog scan.

## Track discovery

Published tracks receive a server-reserved five-character uppercase
alphanumeric code, separate from the existing internal ID and export
signature. A code stays with the publication across updates and unpublishing;
its reservation is never reassigned to another track. Unpublished local
tracks do not need a code. Downloads retain the marketplace code in their local
library metadata without changing the signed source.

The marketplace and local library can filter by environment, up to three shared
track tags and ghost duration. Selected tags must all match; a track can have
up to three preset tags. Drift is a race type, so it has its own filter and uses the same tags. Older tracks and listings with the retired “Drifting” tag remain readable. The editor, filters and track details show only current tags. Editing tags frees the retired slot without rewriting saved tracks during browsing.
Duration uses an actual saved ghost: Short is under 60 seconds, Medium is
60 through 180 seconds, and Long is over 180 seconds. Tracks with no saved
ghost do not match a duration filter. The marketplace applies filters before
pagination; local results are paged to keep large libraries responsive.

Discovery metadata is independent of physics and existing score or ghost keys.
A Save As copy is a new track and must not inherit the source publication code.
The existing publication and account deletion rules continue to apply.

## Creator workshop

The editable track library is the Creator workshop. Owned race-ready cards keep Edit as their main action and add a visible Test race shortcut when no saved ghost time is known, Publish track when a ghost time is available, or Manage publication when a server-reserved short code exists. A code does not prove that a track is currently published, and a local ghost time does not by itself prove that the signed export is valid. The existing publication dialog loads authoritative status, verifies the current revision and ghost and requires explicit consent. Imported originals, seeded tracks and incomplete tracks do not receive these shortcuts; existing View, Edit, sharing and overflow management remain. Test race opens the normal race setup and returns to the Creator workshop on Back; it does not force a mode or skip validation. The card owns the single visibility-limited glass lens; the next-step control is a native painted foreground button. No catalog requests or extra ghost loads are made for this hint.

## Discover layout

Discover uses a compact Top/New sort and accessible 44px refresh, search and filter icons. Filters expand inline across the full toolbar width in portrait and landscape; tag checkboxes wrap in the available width instead of opening a narrow absolute popup. Discover inherits the shared library background and its Low graphics and accessibility fallbacks. Only the header close action exits the screen. Owned listings display attribution and score without unusable voting controls. A single listing can span the grid; short landscape uses horizontal rows and a compact header. Keep the existing signed import, moderation, filters and bounded pagination contracts. The existing visibility-limited card optics remain in use. Review 320px portrait and short landscape captures before visual acceptance.

## Race directly from Discover

Other players' published circuits expose Race as the primary action and Save to library as the save-only alternative. Race uses the same authenticated download and signed import transaction, validates race readiness before saving, and enters ordinary Race Setup only while the originating Discover view and account are still current. Both Race and Save to library compare the returned publication revision to the visible listing; a mismatch refreshes the first catalog page using the current filters and requires the player to select the updated listing again. Save to library and Race reuse the same read-only copy when the verified signed payload (including any signed challenge reply) and trusted short code match, preserving its local ID and race records. Save to library leaves Discover open. Changed publications remain separate revisions. Race automatically saves the read-only circuit for later offline play; it does not change the player's selected race mode or start without setup confirmation. Back from setup returns to Discover, including its original Home or Nearby entry point. Returning reloads the catalog. A failed or cancelled import never launches a race; the existing save-only flow and moderation remain available. Own publications are not downloaded through this route.

## Unified track browsing

Guests and registered players can switch between **All**, **Races** and **Drift**. The star filters favorites. **More filters** groups My tracks, Downloaded and Official with environment, ghost duration and race tags. The Drift view offers My tracks, Downloaded and Practice alongside environment and tags. It hides ghost duration. Starting a Drift run, opening Workshop or changing a filter never queries the public catalog.

**Discover** opens the public catalog from the track picker. Its All, Races and Drift filters apply to published tracks. Back restores the local browser and its filters. Race Setup keeps the Discover origin for its own Back action. Cup and Nearby pickers stay limited to their supported race tracks.

## Creator browsing

Tap a creator name to browse the exact publishing account's currently public tracks. The authenticated list route accepts `creatorOf` (a public track ID), resolves that visible publication server-side, and adds an indexed publisher equality predicate before paging. The response echoes the anchor for version compatibility; older servers cannot silently display an unrelated catalog as the creator's collection. Cursors bind to a digest of the publisher scope; no account IDs, private profiles or content payloads are returned. Existing blocked, suspended and moderated content policies apply to both anchor and results. Unpublished anchors cease to authorize browsing; All creators resets the scope. This is a public collection view, not a follow system, public profile or identity attestation.

## Portrait track actions

At portrait widths up to 700 CSS pixels, Workshop overflow actions use the existing full-screen destination body: the selected circuit and its action/tag controls replace the browsing grid until Back or the overflow trigger closes them. Back restores the prior scroll position; a second Back leaves the Workshop. Desktop retains the contextual overflow. Track metadata uses a named information icon and opens in flow across both columns on compact portrait screens. Discover creator actions occupy a full grid row when expanded, preserving the existing single active creator-action state. Secondary action labels wrap; the card remains the sole repeated optical surface. No publication, race, tag persistence or moderation rules change. Verify at 320, 360, 390 and 412 CSS pixels, short landscape and device Back before visual acceptance.
