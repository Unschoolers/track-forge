import { describe, expect, it, vi } from 'vitest'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { INBOX_CHALLENGE_MIGRATION_MARKER, migrateInboxChallengeTracksV1, planInboxChallengeTrackMigration } from '@/migrations/migration_inbox_challenge_tracks_v1'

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
    inboxChallengeOrigin: { id: '1796688000000:' + id.padEnd(64, 'a'), owner: 'account' } }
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
    const first = tracks[0]!
    const second = tracks[1]!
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
