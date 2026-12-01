# Phase 5a — private track revision backups

This is a disabled, allowlisted backend preview, not a public track library. The route GET/POST /api/trackforge/tracks/backup requires Google authentication and TRACKFORGE_TRACKS_ENABLED=true plus the exact subject in TRACKFORGE_TRACK_PREVIEW_USERS. Normal local saves are unchanged. The Android preview exposes private backups in the Track garage.

## Resources (not provisioned by code)

Reuse the existing Cosmos account and database trackforge-prod. The storage refactor removes the separate application Blob dependency before track activation. Create tracks with partition key /trackId and ghosts with /ghostId; records remains /leaderboardId. Use no TTL for immutable content. The existing Function App's database-scoped Cosmos data contributor role covers these containers; no additional storage account, account key, SAS, or Blob IAM grant is required. Do not remove Azure Functions' own host storage (AzureWebJobsStorage).

Each track revision is one immutable Cosmos document with metadata and a gzip/Base64 payload. The item id is SHA-256 of the exact exported UTF-8 content; trackId is SHA-256 of the authenticated Google subject and original local track ID. Point reads use id and partition key. Keep metadata indexed and exclude the compressed payload from indexing; for tracks and ghosts use the following indexing policy (the records container retains default indexing):

```json
{
  "indexingMode": "consistent",
  "automatic": true,
  "includedPaths": [{ "path": "/*" }],
  "excludedPaths": [{ "path": "/payload/*" }, { "path": "/\"_etag\"/?" }]
}
```

The application enforces a 1,800,000-byte serialized document limit, with headroom below Cosmos DB's 2 MB limit. Raw track limits stay 2,000,000 UTF-16 code units / 6 MB UTF-8; oversized incompressible exports return 413, rather than splitting or silently dropping content. Raw ghost limits stay 1 MB. Decompression is bounded by the stored uncompressed byte count and the original raw limit. Metadata queries project only metadata, never the compressed payload. Verify storage and RU costs in the live preview before activation. Keep feature switches disabled until containers and indexing policies are configured.

## Backup semantics

POST raw Track Forge JSON export as text, maximum 2,000,000 UTF-16 code units / 6 MB UTF-8. Envelope checks only; signed originals/replies are retained byte-for-byte for subsequent normal game import. The backend does not claim to verify signatures, geometry, authorship, or creator ghosts yet. A backup is private, not playable/rankable by virtue of being stored. GET takes trackId and revision from the returned metadata; another user receives 404 before decompression. Content digest and size verified before restore. Metadata and compressed content commit in one atomic create; same-content retries are idempotent, different content creates a separate immutable revision. There are no separate track payload orphans. No silent overwrite, no mutable latest pointer, account-scoped listing available in Phase 5b. Cosmos SDK uses managed identity, create-only semantics, and point reads.

## Later Phase 5 slices

- Quotas, backup deletion/export, retry reconciliation and client restore with existing import validation. Never replace local tracks silently; restore as copy.
- Publication moderation and account-to-signing-key binding before enabling public visibility. Public published revisions will remain immutable; sharing an imported track does not transfer authorship. Owner/visibility, published revision and provenance metadata must be server controlled.
- records container /leaderboardId. One verified best per user/category; leaderboardIdentity separates immutable track revision, physics version, vehicle build, car, mode, direction, laps and difficulty. Do not use legacy noncryptographic courseIdentity as a security boundary. Internal verified best persistence and owner-only read preview available in Phase 5c; no public ranked submission endpoint.
- Cosmos ghosts container (/ghostId), bounded compressed frame payload and content hashes. A pose-only ghost cannot prove legal inputs or race completion. Server-authoritative session/replay verification must precede any competitive record or reward ingestion.
- Real production preview integration tests, public rate limits, abuse controls, account deletion and data retention, approved rollout. Never enable unfinished features.

Reference: Azure Cosmos DB NoSQL resource limits and indexing policy documentation (learn.microsoft.com).

## Phase 5b — library and publishing preflight
GET /api/trackforge/tracks/library returns one metadata-only page (25 items) and an optional Cosmos continuation token; the verified Google subject is the only account filter. This is a parameterized cross-partition query because /trackId is the primary key; measure RUs and add an owner-partitioned projection if discovery becomes expensive. Cursor is opaque, not authorization. GET /api/trackforge/tracks/validate?trackId=...&revision=... restores an owned immutable revision and runs the actual game shared import codec (including signature verification) bundled for Node with Rolldown. Additional preflight rejects draft, truncated/oversized, too-short and non-closed circuit routes. No full terrain/race simulation or account-linked authorship proof yet. Response always includes publishable:false; no public publishing route or public visibility mutation. Both routes use the existing disabled allowlist gate. API CI tracks shared validator dependencies, and deployment verifies the bundled file exists and all track routes remain disabled. No new resources beyond Phase 5a.

## Phase 5c — verified best and ghost storage foundation

Provision records in trackforge-prod with /leaderboardId, default indexing and no TTL; create ghosts with /ghostId and the payload-excluding indexing policy above. Ghosts are immutable gzip/Base64 documents; ghostId is the account/category hash and id is the content digest. No additional accounts or keys. Code does not provision resources. TRACKFORGE_RECORDS_ENABLED and TRACKFORGE_TRACKS_ENABLED both default false, forced off at deployment; existing track preview allowlist also applies. No client UI, no production writes.

Internal VerifiedRace contract requires verifier-generated session ID, account subject, immutable ranked category, finish timestamp, integer microsecond time, and generated ghost frames. No public POST, no direct client time/replay submission. Actual deterministic race verification and session issuance remain unimplemented; validating frame shape does not prove a race. Private preview only allows records for a revision owned by the same account. Before shared competition implement published-revision authorization, privacy/moderation, verified replay integration and account deletion.

One best document per account/category, partitioned by leaderboardId. A slower or equal run cannot replace a faster run. Conditional create and ETag replacement handle concurrent improvements. Ghost is created first under a deterministic account/category/content hash key; then the best pointer changes, so the old best remains readable if persistence fails. Hash/byte length are checked on download. Bounded ghost frame count (3000), payload (1 MB), race duration (1 hour) and time monotonicity. Ghost retention/cleanup of superseded or orphaned content remains a release gate. Same current-best session with changed facts is rejected; durable all-session replay/reward deduplication belongs to the authoritative session/receipt pipeline (Phase 4 receipts), not the best-record table.

GET /api/trackforge/records/leaderboard and /records/ghost require trackId, revision and leaderboardId, Google identity, allowlist and revision ownership before record reads. Top 25 is a bounded single-partition query; only owner records are permitted in this private preview. No Google subject, storage path, ETag or session ID returned. Ghost returns the authenticated player's best ghost, never arbitrary content addresses. Public leaderboard visibility and cross-account competition are not enabled.

## Phase 5d — deterministic replay foundation
Reuse the fixed 60 Hz game engine in a second headless Rolldown bundle, SHA-256 of its exact packaged bytes identifies physics version. No new physics or blockchain dependency. Internal session descriptor generated with crypto seed, UUID, owner, revision, fixed setup and 15-minute lifetime; it is NOT yet a persistent issued session or signed client token. Trusted server code must own the descriptor. Replay inputs are lossless run-length rows [ticks, steering, throttle, braking, recover], no positions, result time, seed, setup or client clock accepted in the proof. A recovery is one tick. Preview limits: stock solo time-trial, normal difficulty, default grid, 1–5 laps, 18,000 ticks (5 minutes), 1 MB tape, 20,000 world-unit road and 2,000 terrain cells. Point-to-point requires one lap. Reuses actual import/signature codec, bounded road construction and GhostRecording. Finish time comes only from physics, ghost generated server-side. Reject unfinished runs, wrong account, revision/version, expired sessions and trailing inputs. Tests run the actual packaged physics against a straight stage and check repeatability and malformed proof rejection.

Not yet connected to game input capture, API routes, persistent single-use sessions, record or reward writes. Those require authenticated issuance, durable submission fingerprint/receipt, retry coordination, cross-runtime browser/Android equivalence tests, CPU isolation/timeouts and quotas. JS floating point is not promised bitwise identical across engines; the server result is authoritative. Valid input replay proves achievable motion, not human play; bot detection and live input attestation are separate. No public proof checker or activation in this slice. All existing switches remain off.

The version-1 proof envelope is `{version:1,sessionId,controls}`. The server rejects mismatched IDs, additional fields and proofs whose tick duration exceeds time since issuance (1-second tolerance). Equivalent adjacent non-recovery control runs are canonicalized before hashing; the proof digest includes session, account, track, revision, physics bundle, car, laps and seed. This is a reproducibility check, not a human-attestation mechanism. The first preview fixes normal difficulty, stock builds and the default grid; no production route exists. Persistent one-shot session binding and a stable server finish timestamp are required before any record/reward commit. Add worker isolation and a measured CPU budget before exposing the verifier to untrusted HTTP requests. Cross-runtime Android/WebView parity still requires golden replay tests.


## Private client backup preview

The inventory response advertises trackBackupsAllowed only when the existing TRACKFORGE_TRACKS_ENABLED and TRACKFORGE_TRACK_PREVIEW_USERS gates authorize the verified account. The Android preview exposes a collapsed Cloud track backups section in the normal Track garage, not a public library. Back up an explicitly selected saved track (preserve signed originals/replies; otherwise serialize the local export); list owner-only revisions in pages; restore verifies the SHA-256 and imports a separate read-only copy through the existing import validation. Save As creates an editable copy. No background uploads, automatic replacement, public publishing, track deletion or local score migration. Requires the tracks Cosmos container (/trackId) with payload excluded from indexing and the existing database-scoped managed identity permissions before activation. Keep the feature disabled until these are verified. No new verified records or ghost submissions are exposed.

## Storage cutover

This replaces the inactive Blob-backed preview, not a data migration. If any old metadata-only revisions were written, do not enable the new storage against them until they have been migrated and verified; the new reader fails closed on missing compressed content. No old data is deleted or automatically overwritten. Ghost writes and best-record pointers are still separate Cosmos items; superseded/orphaned ghost cleanup remains a release gate. The prior Blob storage app setting is no longer used.


## Casual device sync

The /api/trackforge/personal-sync route uses authenticated, private items of kind personal-sync. All authenticated users may synchronize all three kinds when TRACKFORGE_ENABLED is true. Each container uses its existing partition field with a hash of the verified account subject and a distinct personal-sync namespace. IDs hash kind, local key and content digest. Immutable creates and metadata-only paginated listings allow safe retries; payload size limits and SHA-256 verification still apply. These are client-trusted personal data, not ranked submissions. Exclude /payload/* from indexing in **records** as well as tracks and ghosts, keeping other metadata indexed. The old explicit track backup API remains available. No Blob resources required.

## Current production access (supersedes preview gates above)

Private track backup, personal score and ghost synchronization, and owner-only record reads are available to every authenticated Google account while TRACKFORGE_ENABLED is true. No subject allowlist or per-feature switch remains. Authentication, ownership checks, immutable snapshots, size limits and hash validation are unchanged. No public publishing or ranked submission route is introduced. Total account storage quotas and retention are not implemented; monitor storage and request costs.

## Personal sync consolidation (Phase 3 early slice)

Immutable content hashes still protect normal POST/GET and old APK compatibility. A separate bounded maintenance endpoint consolidates personal-sync rows per authenticated account partition and exact local key, never verified records/ghosts or private-track-revision backups.

- Ghosts: existing shared replay validation, fastest valid run; equal times use deterministic serialized-content tie-break to make devices converge.
- Scores: use existing shared decoder and top-five-per-category rule; merge distinct entries from the selected snapshots, retain unsupported or lossy-decoded snapshots. Equal-time ordering is deterministic. The canonical merged result is created if absent.
- Tracks: operator review only, compact JSON-equivalent snapshots (object property order differences). Different geometry, race revision, name, timestamp, signatures, and other metadata are preserved. Do not infer that a newer track edit supersedes an older one or discard historical dependencies.
- Each transaction examines at most 24 rows and 16 MB raw input for one key. Validated survivor creation or conditional replacement and conditional deletion of superseded rows commit in one Cosmos transactional batch within the same partition. Conflict/missing source aborts the transaction; a later pass can replan. Exact original hashes still identify normal uploads. A different device listing an item just before compaction may need to retry normal sync on 404; no replacement content is returned under an old hash.
- New clients automatically compact up to five repeated keys per score/ghost kind after normal pull/push when the backend advertises capability. Explicit recovery remains read-only. Legacy clients remain compatible; they do not trigger maintenance. No automatic track cleanup or container TTL.

### Operational rollout and preview

Deploy backend/client first with `TRACKFORGE_SYNC_COMPACTION_ENABLED` absent or false. Operator-only function-key protected POST `/api/trackforge/diagnostics/personal-sync-compaction` takes:

```json
{"kind":"ghost","partition":"<64-character partition hash>","key":"<exact local key>","apply":false}
```

Use the relevant partition field (/ghostId, /leaderboardId, /trackId) and c.key from the Cosmos query. No Google subject or raw payload is returned. Report fields: examined, removable, removed, rawBytesReclaimed (uncompressed, not billed storage), createsSnapshot, skipped, dryRun. Check representative account/key groups for all three kinds; confirm a recoverable Cosmos backup exists before enabling deletion. Dry run never writes. After review and approval, explicitly set `TRACKFORGE_SYNC_COMPACTION_ENABLED=true` in the Function App. New clients will incrementally consolidate scores and ghosts at the end of normal sync; operator can submit apply:true per reviewed key, with the same safety rules re-evaluated against current data. Track compaction requires review of pending track acknowledgements / device baselines and should be done while the affected devices are idle. Repeat dry run after apply. Do not add TTL. No production settings or stored data are changed by this PR itself; turning flag off stops maintenance but does not restore previously removed versions. A safe retention policy for distinct track revisions and tombstones requires separate conflict/dependency design.
