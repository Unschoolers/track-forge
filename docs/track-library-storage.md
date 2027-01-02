# Track library storage

## Drift ownership and legacy courses

Drift uses the track repository and the existing IndexedDB transaction boundaries. The key for a Drift row contains the active player ID and track ID. Race keys are unchanged. The repository exposes only the current player's Drift courses. A closed editor circuit has a terminal point at the start, which the adapter removes before passing the route to the Drift simulation.

The repository reads legacy course collections on demand. A successful explicit save writes the course and a receipt atomically. The receipt suppresses the legacy entry even if the saved course is later deleted. Deleting a legacy course directly records its dismissal without importing it. An interrupted write leaves the previous version available. The old local collection remains intact for recovery. Legacy entries do not participate in cloud backup or publication.

Saved Drift tracks use the existing personal track sync. The client requests `driftTrackSync=1` and requires confirmation on every page before transferring Drift courses. Old clients see ordinary tracks only. Drift uploads use `driftContent` and a versioned road layout so old servers reject the write and old decoders cannot silently turn a course into a standard race. A conflicting ID cannot replace a standard race or a legacy course. Regular score and ghost sync never includes Drift personal bests or publication evidence.

Automatic sync respects a retained legacy receipt when the saved Drift row is missing. **Recover missing cloud data** can restore the verified account's backup under its original ID. The write checks the receipt and both track keys in the same transaction, leaves the receipt and legacy source intact, and preserves any existing track. Repeating recovery leaves the restored course in place without creating a duplicate.

Deploy the API to all instances before releasing Drift-capable clients. After the first Drift backup, any rollback must retain the listing filter for clients that have not opted in. A server without this filter could return a Drift row to an older client and interrupt that client’s backup.

### Client rollback

Opening the updated client upgrades the track library database to version 2, even on devices without Drift courses. This prevents a version 1 client from including private rows it cannot decode in a global recovery export. The upgrade preserves existing Race rows and leaves legacy Drift courses local.

Retain the version 2 storage adapter, owner checks and recovery filtering in any rollback client. A binary pinned to IndexedDB version 1 fails to open the upgraded database with `VersionError`. Restore a compatible client on that device and reopen the library. Do not clear site data, delete the database or reinstall as a recovery step, as this could destroy unsynced tracks.

## Incident and contract

Android 2.0.1806.1 received the large Nearby track and reached share review, then saving failed. The diagnostic export had no persistence failure. The old repository rewrote a single uncompressed localStorage library on every save; quota exhaustion is plausible but not confirmed.

The IndexedDB repository stores one canonical record per track ID and uses a synchronous hydrated read cache. Saves, deletes and attribution batches are asynchronous in production; the cache and successful UI transition happen only after the transaction completes. The existing synchronous repository remains a migration reader and test adapter. Existing Race file versions and transfer behavior remain unchanged. Scores, ghosts, IDs, revisions and preferences keep their existing formats.

Imported originals use the persisted `origin: imported` marker. Saves check that
marker inside the write transaction, including when another window added the
original after cache hydration. Every write also compares persisted rows with
the version hydrated by that repository. A stale save, batch, or delete fails
with `track_conflict` and leaves the cache unchanged; the editor keeps its draft
available for Save As. Matching imported entries remain deletable, while saves
cannot overwrite them. A stale delete cannot erase a newer edit or remove its
scores, and a stale save cannot recreate a row deleted in another window. Save
As assigns a new ID and regular editing permissions. Deleting a local library
entry remains available from the garage and solo race picker, after an in-game
confirmation naming the track and warning
that saved race records are removed. Cancel/Back preserves the library view;
system tracks and Cup/Nearby selection do not offer deletion.

## Migration and rollback

Version 1 of `trackforge-track-library` creates `tracks` and `legacyBackup` in one atomic upgrade transaction. Read the same v1/v2 library and recoverable autosave sources without quota-limited writes, normalize with the existing codec, and retain exact source strings in the backup store. Only after opening and reading the committed database remove unchanged source keys; an interrupted cleanup can retry at startup. Subsequent launches do not reimport old tracks. Failed opens surface through startup error handling, not a stale or empty fallback library. Do not downgrade to the old binary without exporting the current tracks: old binaries cannot read IndexedDB. Keep the backup store for recovery.

## Undecodable rows

Normal startup remains fail-visible when a persisted track cannot be decoded. The title offers an export of the row values for diagnosis and an explicit choice to continue with readable tracks. Recovery leaves undecodable rows at their existing IndexedDB keys, protects those keys from save/delete operations, and skips startup track cleanup and legacy-key cleanup for that launch. The opt-in is consumed after a successful repository open so later starts can surface newly damaged data. Database open/read failures remain separate startup errors and cannot be bypassed by row recovery.

## Verification

Check large imported libraries beyond 5 MiB, migration and reload, transaction aborts, IDs/revisions, and retry without false success. Verify explicit-save and cancel behavior, share acknowledgement timing and production startup. The original Android quota error is still unconfirmed.

## Discovery metadata

Tracks may store up to three known descriptive tags and, for a marketplace
publication or download, its five-character discovery code. These optional
fields do not replace the internal ID and must not change the race revision or
invalidate saved ghosts. A copied track retains descriptive tags but receives
no publication code. Missing fields in older tracks remain valid. Codes from
untrusted imported files are not treated as marketplace assignments; the
marketplace supplies the code separately after validating the download.

New tracks start as unsaved editor drafts. The first deliberate Save (including Save during exit confirmation) requests a unique name and up to three optional tags, then commits both metadata and geometry in one library write. Cancel preserves the draft; Discard creates no library row. Later saves do not prompt for metadata. Rename and tag editing remain separate actions.

## Inbox challenge provenance

Imported signed ghost challenges can carry optional private routing metadata (original inbox message ID and receiving account). This is persisted atomically with the track and restored by the track codec and private account backup. Reuse only copies with the same signed bytes and same message/account identity. Read-only tracks without this metadata remain valid; no destructive migration is necessary. Editable copies, shared exports and Nearby geometry exclude it; external track imports cannot supply trusted inbox provenance. Reverting the feature ignores the optional field.

Account-scoped recovery and consolidation leave another player's private challenge
rows, scores and ghosts alone. This includes destinations reached through old
track IDs. The one-time device migration still stores each received replay under
its original owner.

## Record durability

Only a successful read can establish that a storage key is absent. If a score
or ghost bank cannot be read, local play can continue but writes and migration
must leave the bank intact. Sync also stops on unreadable record banks, track
retirement journals or sync checkpoints. A later pass can retry from the
original data.

Before replacing an existing cloud score list, sync checks that the outgoing
scores include the result of merging that cloud version. A local reset or a
write from another tab can invalidate the earlier comparison. The same
per-category best-five rule applies when merging again.

## Private synchronization performance

Normal manual and automatic sync both verify authoritative remote metadata before
reusing an in-memory, owner/epoch-scoped per-kind checkpoint. Explicit recovery
still reads all in-scope remote payloads and never uploads. A local revision change,
remote version or retirement graph change, pending write, or conflict prevents
checkpoint reuse. Unchanged score merges do not rewrite the score bank or advance
its local revision.

Track, score and ghost metadata listings are independent reads and may overlap.
They settle before application; track restoration and retirement reconciliation
still precede score and ghost application. Preserve bounded payload windows,
conditional writes, account guards, and durable pending-write checkpoints.

Baseline: build 3665.1 warm sync on Android took 3,196 ms with 13 requests
(rewards 749 ms, tracks 1,236 ms, records 962 ms, ghosts 248 ms).
Measure repeated warm sync, cross-device edits, and explicit recovery separately.
Report request counts and actual elapsed time, not the sum of concurrent request
durations. The first sync after process restart still validates local state.
The changes do not alter the wire format or persisted schema; rollback is a
normal client code revert.

## Road decorations

See [Road decorations](road-decorations.md) for the optional per-section style, signed import behavior and rollback considerations.
