# Phase 5a — private track revision backups

This is a disabled, allowlisted backend preview, not a public track library. The route GET/POST /api/trackforge/tracks/backup requires Google authentication and TRACKFORGE_TRACKS_ENABLED=true plus the exact subject in TRACKFORGE_TRACK_PREVIEW_USERS. Normal gameplay and local track saves are unchanged. No client UI is connected.

## Resources (not provisioned by code)

Reuse the existing Cosmos account and database trackforge-prod; create tracks with partition key /trackId, default indexing and no TTL. Each private revision is a small metadata document, id = SHA-256 of exact exported UTF-8 content; trackId = SHA-256 of the authenticated Google subject and original local track ID. No geometry in Cosmos. Point reads use id and partition key. Create a private Blob container tracks (no anonymous access), and grant the Function App system identity Blob Data Contributor scoped only to that container. Set TRACKFORGE_TRACK_STORAGE_ACCOUNT to its storage account name. Existing Cosmos database-scoped data contributor role covers the new container. No account keys or SAS. Keep TRACKFORGE_TRACKS_ENABLED=false. No automatic deployment or provisioning.

## Backup semantics

POST raw Track Forge JSON export as text, maximum 2,000,000 UTF-16 code units / 6 MB UTF-8. Envelope checks only; signed originals/replies are retained byte-for-byte for subsequent normal game import. The backend does not claim to verify signatures, geometry, authorship, or creator ghosts yet. A backup is private, not playable/rankable by virtue of being stored. GET takes trackId and revision from the returned metadata; another user receives 404 before blob reads. Content digest and size verified before restore. The create-only blob is written before metadata; same-content retries are idempotent, different content creates a separate immutable revision. A blob orphan is possible after a failed metadata write: future garbage collection is required. No silent overwrite, no mutable latest pointer, account-scoped listing available in Phase 5b. The storage REST calls use managed identity bearer tokens, fixed storage host, conditional create (If-None-Match: *), and no redirects.

## Later Phase 5 slices

- Quotas, backup deletion/export, retry reconciliation and client restore with existing import validation. Never replace local tracks silently; restore as copy.
- Publication moderation and account-to-signing-key binding before enabling public visibility. Public published revisions will remain immutable; sharing an imported track does not transfer authorship. Owner/visibility, published revision and provenance metadata must be server controlled.
- records container /leaderboardId. One verified best per user/category; leaderboardIdentity separates immutable track revision, physics version, vehicle build, car, mode, direction, laps and difficulty. Do not use legacy noncryptographic courseIdentity as a security boundary. No ranked write or read endpoint yet.
- Private ghosts container, bounded frame payload and content hashes. A pose-only ghost cannot prove legal inputs or race completion. Server-authoritative session/replay verification must precede any competitive record or reward ingestion.
- Real production preview integration tests, public rate limits, abuse controls, account deletion and data retention, approved rollout. Never enable unfinished features.

Reference: Azure Storage Put Blob, Get Blob and Microsoft Entra REST authorization documentation (learn.microsoft.com).

## Phase 5b — library and publishing preflight
GET /api/trackforge/tracks/library returns one metadata-only page (25 items) and an optional Cosmos continuation token; the verified Google subject is the only account filter. This is a parameterized cross-partition query because /trackId is the primary key; measure RUs and add an owner-partitioned projection if discovery becomes expensive. Cursor is opaque, not authorization. GET /api/trackforge/tracks/validate?trackId=...&revision=... restores an owned immutable revision and runs the actual game shared import codec (including signature verification) bundled for Node with Rolldown. Additional preflight rejects draft, truncated/oversized, too-short and non-closed circuit routes. No full terrain/race simulation or account-linked authorship proof yet. Response always includes publishable:false; no public publishing route or public visibility mutation. Both routes use the existing disabled allowlist gate. API CI tracks shared validator dependencies, and deployment verifies the bundled file exists and all track routes remain disabled. No new resources beyond Phase 5a.
