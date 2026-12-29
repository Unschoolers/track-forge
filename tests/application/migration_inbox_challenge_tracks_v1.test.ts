import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it, vi } from 'vitest'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { localInboxConsolidation } from '@/migrations/inboxChallengeLocalConsolidation'
import { createInboxRetirement, INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey, readAccountInboxRetirements, releasePinnedInboxDestination, saveInboxRetirements } from '@/application/library/inboxTrackRetirements'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
import { restoreLastChallenge } from '@/application/race/restoreLastChallenge'
import { friendChallengeSetup } from '@/application/race/friendChallengeSetup'
import { courseIdentity } from '@/application/race/raceRecords'
import { findCanonicalChallengeTrack, canonicalChallengeTrack, canonicalInboxTrackId, selectReceivedChallenge } from '@/application/library/canonicalChallengeTrack'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { INBOX_CHALLENGE_MIGRATION_MARKER, migrateInboxChallengeTracksV1, planInboxChallengeTrackMigration, reconcileRestoredInboxTracks } from '@/migrations/migration_inbox_challenge_tracks_v1'

const original = { ...createStarterTrack(asTrackId('original'), 1), origin: 'local' as const, creator: { id: 'creator-123', name: 'Racer' } }
const ghost = { car: 'blue' as const, laps: 1 as const, time: 5, frames: [
  { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
  { t: 5, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
] }
async function imported(content: string, id: string, createdAt: number): Promise<Track> {
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok || !parsed.signedSource) throw new Error('Expected signed fixture')
  return { ...parsed.track, id: asTrackId(id), origin: 'imported', createdAt,
    signedSource: parsed.signedSource, ...(parsed.signedChallengeSource ? { signedChallengeSource: parsed.signedChallengeSource } : {}),
    inboxChallengeOrigin: { id: `1796688000000:${id.padEnd(64, 'a')}`, owner: 'account' } }
}

async function fixtures() {
  const keys = await createTrackSigningKey()
  const getKeys = async () => keys
  const first = await serializeSignedTrack({ ...original, creatorChallenge: ghost }, getKeys)
  const second = await serializeSignedTrack({ ...original, creatorChallenge: { ...ghost, car: 'red' } }, getKeys)
  const reply = await serializeSignedTrackReply(first, { ...ghost, car: 'green' }, getKeys)
  const signer = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))))
  return { signer, tracks: [await imported(first, 'a', 10), await imported(second, 'b', 20), await imported(reply, 'c', 30)] }
}

describe('inbox challenge track migration v1', () => {
  it('groups different signed ghosts and reply wrappers under the oldest matching track', async () => {
    const { tracks } = await fixtures()
    const merges = await planInboxChallengeTrackMigration([...tracks].reverse())
    expect(merges.map(({ canonical, duplicate }) => [canonical.id, duplicate.id])).toEqual([['a', 'b'], ['a', 'c']])
  })
  it('prefers the owned original only with the correct signer and leaves unrelated tracks intact', async () => {
    const { tracks, signer } = await fixtures()
    const fork = { ...original, id: asTrackId('fork') }
    const merges = await planInboxChallengeTrackMigration([fork, original, ...tracks], signer)
    expect(merges.map(merge => merge.canonical.id)).toEqual(['original', 'original', 'original'])
    expect((await planInboxChallengeTrackMigration([original, ...tracks], 'different-key')).map(merge => merge.canonical.id)).toEqual(['a', 'a'])
  })
  it('does not retire an altered layout or a regular file import', async () => {
    const { tracks } = await fixtures()
    const first = requireFixture(tracks[0])
    const second = requireFixture(tracks[1])
    const { inboxChallengeOrigin, ...file } = second
    void inboxChallengeOrigin
    const altered = { ...second, start: { ratio: 0.2, reversed: true } }
    expect(await planInboxChallengeTrackMigration([first, file, altered])).toEqual([])
  })
  it('marks completion only after successful consolidation and skips a completed run', async () => {
    const { tracks } = await fixtures()
    const values = new Map<string, string>()
    const storage = { get: (key: string) => values.get(key) ?? null,
      set: (key: string, value: string) => { values.set(key, value); return true },
      remove: (key: string) => values.delete(key) }
    const consolidate = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('write failed')).mockResolvedValue(undefined)
    const port = { list: () => tracks, consolidate }
    await expect(migrateInboxChallengeTracksV1(storage, port)).rejects.toThrow('write failed')
    expect(values.has(INBOX_CHALLENGE_MIGRATION_MARKER)).toBe(false)
    expect(await migrateInboxChallengeTracksV1(storage, port)).toBe(2)
    expect(await migrateInboxChallengeTracksV1(storage, port)).toBe(0)
    expect(consolidate).toHaveBeenCalledTimes(2)
  })
})

function memoryStorage() {
  const values = new Map<string, string>()
  return { get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => { values.set(key, value); return true },
    remove: (key: string) => { values.delete(key); return true } }
}

function reconciliationFixture(tracks: readonly Track[]) {
  const storage = memoryStorage()
  const scores = new BrowserScoreRepository(storage)
  const rows = new Map(tracks.map(track => [track.id, track]))
  const received: string[] = []
  const port = localInboxConsolidation({
    storage, scores, ghosts: new BrowserGhostRepository(storage),
    tracks: {
      list: () => [...rows.values()],
      async consolidateInboxTracks(rewrites, retired) {
        for (const track of retired) rows.delete(track.id)
        for (const track of rewrites) rows.set(track.id, track)
        return true
      },
    },
    received: { put: async ghost => { received.push(ghost.messageId) }, list: async () => [] },
    preferences: {
      load: () => ({ car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }),
      save: () => true,
    },
    lastRace: { load: () => null, save: () => true },
    cups: { load: () => ({ checkpoint: null, bestPlacement: null }), save: () => true },
  })
  return { storage, scores, rows, received, port }
}

it('never converts a different account’s lone restored challenge into an unrestricted course', async () => {
  const { tracks } = await fixtures()
  const privateTrack = requireFixture(tracks[0])
  const { rows, received, port } = reconciliationFixture([privateTrack])
  await reconcileRestoredInboxTracks(port, undefined, 'other')
  expect(rows.get(privateTrack.id)).toEqual(privateTrack)
  expect(received).toEqual([])
})

it('rejects a matching private destination from another account when proving a scoped retirement', async () => {
  const { tracks } = await fixtures()
  const first = requireFixture(tracks[0])
  const second = requireFixture(tracks[1])
  const foreign = { ...first, inboxChallengeOrigin: { ...requireFixture(first.inboxChallengeOrigin), owner: 'other' } }
  await expect(createInboxRetirement(second, foreign, 'account')).rejects.toThrow('unverified course')
  // The one-time device migration still separates each signed replay by its original account.
  expect(await createInboxRetirement(second, foreign)).toMatchObject({ owner: 'account', canonicalId: first.id })
})

it('excludes other players’ private challenges from both sides of a restore merge', async () => {
  const { tracks } = await fixtures()
  const first = requireFixture(tracks[0])
  const second = requireFixture(tracks[1])
  const third = requireFixture(tracks[2])
  const privateTrack = { ...first, inboxChallengeOrigin: { ...requireFixture(first.inboxChallengeOrigin), owner: 'other' } }
  const { rows, storage, received, scores, port } = reconciliationFixture([privateTrack, second, third])
  const best = { car: 'blue' as const, difficulty: 'normal' as const, time: 8, recordedAt: 1 }
  expect(scores.record(third.id, best)).toBe(true)
  const merges = await reconcileRestoredInboxTracks(port, undefined, 'account', new Set([privateTrack.id]))
  expect(merges.map(({ canonical, duplicate }) => [canonical.id, duplicate.id])).toEqual([['b', 'c']])
  expect(rows.get(privateTrack.id)).toEqual(privateTrack)
  expect(rows.get(second.id)).toEqual(canonicalChallengeTrack(second))
  expect(rows.has(third.id)).toBe(false)
  expect(received).toEqual([second.inboxChallengeOrigin?.id, third.inboxChallengeOrigin?.id])
  expect(scores.forTrack(second.id)).toEqual([best])
  expect(scores.forTrack(privateTrack.id)).toEqual([])
  expect(readAccountInboxRetirements(storage, 'account')[third.id]?.canonicalId).toBe(second.id)
  expect(await planInboxChallengeTrackMigration([second, third, privateTrack], undefined, 'other')).toEqual([])
})

it('consolidates real score and ghost banks before deleting the source track rows', async () => {
  const { tracks } = await fixtures()
  const first = requireFixture(tracks[0])
  const second = requireFixture(tracks[1])
  const third = requireFixture(tracks[2])
  const storage = memoryStorage()
  const scores = new BrowserScoreRepository(storage)
  const ghosts = new BrowserGhostRepository(storage)
  const category = { course: courseIdentity(first), laps: 1, mode: 'ghost' as const }
  scores.record(first.id, { car: 'blue', difficulty: 'normal', time: 8, recordedAt: 1, category })
  scores.record(second.id, { car: 'blue', difficulty: 'normal', time: 5, recordedAt: 2, category })
  expect(ghosts.record(first, { car: 'blue', laps: 1 }, 8, [requireFixture(ghost.frames[0]), { ...requireFixture(ghost.frames[1]), t: 8 }])).toBe(true)
  expect(ghosts.record(second, { car: 'blue', laps: 1 }, 5, ghost.frames)).toBe(true)
  let saved = [...tracks]
  const retire = vi.fn(async (rewrites: readonly Track[], retired: readonly Track[]) => {
    expect(scores.forTrack(first.id).map(score => score.time)).toEqual([5, 8])
    expect(ghosts.load(first, { car: 'blue', laps: 1 })?.time).toBe(5)
    expect(readAccountInboxRetirements(storage, 'account')[second.id]?.canonicalId).toBe(first.id)
    saved = [...saved.filter(track => ![...rewrites, ...retired].some(row => row.id === track.id)), ...rewrites]
    return true
  })
  const put = vi.fn(async () => undefined)
  const preferences = {
    car: 'blue' as const, difficulty: 'normal' as const, audioEnabled: true, hapticsEnabled: true,
    dynamicZoomEnabled: true, favoriteTrackIds: [second.id, third.id],
  }
  const savePreferences = vi.fn(() => true)
  const port = localInboxConsolidation({
    storage, scores, ghosts, tracks: { list: () => saved, consolidateInboxTracks: retire },
    received: { put, list: async () => [] },
    preferences: { load: () => preferences, save: savePreferences },
    lastRace: { load: () => null, save: () => true },
    cups: { load: () => ({ checkpoint: null, bestPlacement: null, lineup: [second.id] }), save: () => true },
  })
  expect(await migrateInboxChallengeTracksV1(storage, port)).toBe(2)
  expect(saved.map(track => track.id)).toEqual([first.id])
  expect(saved[0]?.creatorChallenge).toBeUndefined()
  expect(saved[0]?.inboxChallengeOrigin).toBeUndefined()
  expect(saved[0]?.inboxCourse).toBe(true)
  expect(put).toHaveBeenCalledTimes(3)
  expect(scores.forTrack(second.id)).toEqual([])
  expect(ghosts.load(second, { car: 'blue', laps: 1 })).toBeNull()
  expect(savePreferences).toHaveBeenCalledWith({ ...preferences, favoriteTrackIds: [first.id] })
  expect(await migrateInboxChallengeTracksV1(storage, port)).toBe(0)
  expect(retire).toHaveBeenCalledTimes(1)
})

it('selects different exact ghosts without changing the canonical track', async () => {
  const { tracks } = await fixtures()
  const canonical = canonicalChallengeTrack(requireFixture(tracks[0]))
  const incoming = requireFixture(tracks[1])
  const found = await findCanonicalChallengeTrack(incoming, [canonical])
  expect(found?.id).toBe(canonical.id)
  const selected = selectReceivedChallenge(canonical, incoming, requireFixture(incoming.inboxChallengeOrigin))
  expect(selected.id).toBe(canonical.id)
  expect(selected.creatorChallenge?.car).toBe('red')
  expect(selected.inboxChallengeOrigin).toEqual(incoming.inboxChallengeOrigin)
  expect(selected.signedSource).toBe(incoming.signedSource)
  expect(canonical.creatorChallenge).toBeUndefined()
  expect(canonical.inboxChallengeOrigin).toBeUndefined()
})

it('assigns the same canonical ID across devices and distinct IDs to changed layouts', async () => {
  const { tracks } = await fixtures()
  const ids = await Promise.all(tracks.map(canonicalInboxTrackId))
  expect(new Set(ids).size).toBe(1)
  expect(ids[0]).toMatch(/^inbox-course-[a-f0-9]{64}$/)
  const keys = await createTrackSigningKey()
  const changed = await imported(await serializeSignedTrack({ ...original, start: { ratio: 0.2, reversed: false }, creatorChallenge: ghost }, async () => keys), 'd', 40)
  expect(await canonicalInboxTrackId(changed)).not.toBe(ids[0])
})

it('reopens the exact signed challenge after restart without choosing a different ghost', async () => {
  const { tracks } = await fixtures()
  const canonical = canonicalChallengeTrack(requireFixture(tracks[0]))
  const source = requireFixture(tracks[1])
  const selected = selectReceivedChallenge(canonical, source, requireFixture(source.inboxChallengeOrigin))
  const race = { trackId: canonical.id, course: courseIdentity(canonical), setup: requireFixture(friendChallengeSetup(selected)), challenge: requireFixture(source.inboxChallengeOrigin) }
  const rows = tracks.map(track => ({ owner: requireFixture(track.inboxChallengeOrigin).owner, messageId: requireFixture(track.inboxChallengeOrigin).id,
    trackId: canonical.id, content: requireFixture((track.signedChallengeSource ?? track.signedSource)) }))
  const store = { list: async () => rows, put: async () => undefined }
  expect((await restoreLastChallenge(race, canonical, store)).creatorChallenge?.car).toBe('red')
  await expect(restoreLastChallenge({ ...race, challenge: { ...race.challenge, owner: 'other' } }, canonical, store)).rejects.toThrow('evicted')
  await expect(restoreLastChallenge(race, canonical, { ...store, list: async () => [requireFixture(rows[0])] })).rejects.toThrow('evicted')
  await expect(restoreLastChallenge({ ...race, setup: { ...race.setup, car: 'blue' } }, canonical, store)).rejects.toThrow('conditions changed')
})

it('converges previously canonical IDs independently of device order during account sync', async () => {
  const { tracks } = await fixtures()
  const a = canonicalChallengeTrack(requireFixture(tracks[0]))
  const b = canonicalChallengeTrack(requireFixture(tracks[1]))
  const c = { ...canonicalChallengeTrack(requireFixture(tracks[2])), id: await canonicalInboxTrackId(requireFixture(tracks[2])) }
  for (const rows of [[a,b,c], [c,b,a]]) {
    const merges = await planInboxChallengeTrackMigration(rows, undefined, 'account')
    expect(merges.map(merge => merge.canonical.id)).toEqual([c.id, c.id])
    expect(new Set(merges.map(merge => merge.duplicate.id))).toEqual(new Set([a.id,b.id]))
  }
  expect(await planInboxChallengeTrackMigration([a,b,c])).toEqual([])
})

it('honors a server-pinned canonical ID even when a deterministic ID exists', async () => {
  const { tracks } = await fixtures()
  const pinned = canonicalChallengeTrack(requireFixture(tracks[0]))
  const other = { ...canonicalChallengeTrack(requireFixture(tracks[1])), id: await canonicalInboxTrackId(requireFixture(tracks[1])) }
  const merges = await planInboxChallengeTrackMigration([other, pinned, requireFixture(tracks[2])], undefined, 'account', new Set([pinned.id]))
  expect(merges.map(merge => [merge.duplicate.id, merge.canonical.id])).toEqual([[other.id, pinned.id], [requireFixture(tracks[2]).id, pinned.id]])
})

it('releases a provisional reverse alias before applying a server-pinned retirement', async () => {
  const { tracks } = await fixtures()
  const a = canonicalChallengeTrack(requireFixture(tracks[0]))
  const b = canonicalChallengeTrack(requireFixture(tracks[1]))
  const storage = memoryStorage()
  const local = await createInboxRetirement(a, b, 'account')
  const remote = await createInboxRetirement(b, a, 'account')
  storage.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [a.id]: local }))
  storage.set(inboxRetirementsForOwnerKey('account'), JSON.stringify({ [a.id]: local }))
  releasePinnedInboxDestination(storage, remote)
  expect(readAccountInboxRetirements(storage, 'account')[a.id]).toBeUndefined()
  storage.set(inboxRetirementsForOwnerKey('account'), JSON.stringify({ [b.id]: remote }))
  expect(readAccountInboxRetirements(storage, 'account')[b.id]?.canonicalId).toBe(a.id)
})

it('stores new retirements once per owner while preserving legacy journals', async () => {
  const { tracks } = await fixtures()
  const [a,b] = tracks
  const storage = memoryStorage()
  const local = await createInboxRetirement(requireFixture(a), requireFixture(b))
  const other = { ...local, owner: 'other' }
  storage.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ previous: local }))
  saveInboxRetirements(storage, [[requireFixture(a).id, local], [requireFixture(a).id, other]])
  expect(readAccountInboxRetirements(storage, 'account')[requireFixture(a).id]).toEqual(local)
  expect(readAccountInboxRetirements(storage, 'other')[requireFixture(a).id]).toEqual(other)
  expect(readAccountInboxRetirements(storage, 'account').previous).toEqual(local)
  expect(JSON.parse(requireFixture(storage.get(INBOX_RETIREMENTS_KEY)))).toEqual({ previous: local })
})

it.each([INBOX_RETIREMENTS_KEY, inboxRetirementsForOwnerKey('account')])(
  'preserves retired challenge aliases when %s is temporarily unreadable', async failedKey => {
    const { tracks } = await fixtures()
    const original = await createInboxRetirement(requireFixture(tracks[0]), requireFixture(tracks[1]))
    const storage = memoryStorage()
    storage.set(failedKey, JSON.stringify({ previous: original }))
    const unreadable = {
      ...storage,
      get: (key: string) => key === failedKey ? null : storage.get(key),
      getChecked: (key: string) => key === failedKey
        ? { ok: false as const } : { ok: true as const, value: storage.get(key) },
    }
    expect(() => saveInboxRetirements(unreadable, [['next', original]])).toThrow(/retirement journal/i)
    expect(readAccountInboxRetirements(storage, 'account')).toEqual({ previous: original })
    saveInboxRetirements(storage, [['next', original]])
    expect(readAccountInboxRetirements(storage, 'account')).toEqual({ previous: original, next: original })
  })

it('will not create a retirement proof for identical geometry signed by an unrelated author', async () => {
  const { tracks } = await fixtures()
  const unrelatedKeys = await createTrackSigningKey()
  const other = await imported(await serializeSignedTrack({ ...original, creatorChallenge: ghost }, async () => unrelatedKeys), 'd', 40)
  await expect(createInboxRetirement(requireFixture(tracks[0]), canonicalChallengeTrack(other))).rejects.toThrow('unverified course')
})

it('reuses a marketplace original for a received challenge instead of creating another copy', async () => {
  const { tracks } = await fixtures()
  const marketplace = { ...requireFixture(tracks[0]), shortCode: 'KRV04' }
  const { inboxChallengeOrigin: _origin, ...download } = marketplace
  void _origin
  const canonical = canonicalChallengeTrack(requireFixture(tracks[1]))
  expect((await findCanonicalChallengeTrack(requireFixture(tracks[2]), [canonical, download]))?.id).toBe(download.id)
  expect(await createInboxRetirement(canonical, download, 'account')).toMatchObject({ canonicalId: download.id })
  await expect(createInboxRetirement(download, canonical, 'account')).rejects.toThrow('unverified course')
})

it('retires unmarked signed copies only in an explicitly scoped account and preserves the owned original', async () => {
  const { tracks } = await fixtures()
  const { inboxChallengeOrigin: _origin, ...download } = requireFixture(tracks[0])
  void _origin
  await expect(createInboxRetirement(download, original)).rejects.toThrow('unverified course')
  expect(await createInboxRetirement(download, original, 'account')).toMatchObject({ owner: 'account', canonicalId: original.id })
  await expect(createInboxRetirement(requireFixture(tracks[1]), original, 'other')).rejects.toThrow('unverified course')
  await expect(createInboxRetirement(download, { ...original, id: asTrackId('fork') }, 'account')).rejects.toThrow('unverified course')
})
