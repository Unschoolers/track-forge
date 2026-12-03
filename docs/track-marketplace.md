# Public track market

Track libraries and cloud backups stay private unless a player explicitly publishes a track. Signed-in players can browse published tracks and download them through the same validated import path as file and Nearby sharing. Downloads are separate, read-only originals; Save as creates an editable copy. The library filters personal tracks and imported tracks, including existing shared imports.

Publication uses the same signed export format and creator-ghost package as sharing. A published track must pass the game's race-readiness validation and contain a valid signed creator ghost. The publisher's saved ghost is selected using the current race setup when available, then another saved setup for the same track revision. A track edit changes its race revision, so an old ghost does not satisfy this requirement. The server independently validates the signed import, ghost, and race readiness before making it public.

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

Discover public tracks in Multiplayer → Track marketplace. Track library and editor menu expose a contextual Publish action for owned, non-seeded tracks. Publishing explicitly confirms public access; unsaved editor changes must be saved first. The status query `GET /api/trackforge/tracks/public?localTrackId=...` resolves only the authenticated owner's listing. Private backups belong in Options → Profile, not the track library.
