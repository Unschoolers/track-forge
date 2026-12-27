import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { expect, it, vi } from 'vitest'
import { describeBackup, digest, TrackBackups, MAX_TRACK_CHARS, type TrackBackupRevision } from '../../src/tracks/trackBackup.js'
import { leaderboardIdentity, type RankedCategory } from '../../src/racing/rankedIdentity.js'

const track = (name = 'City Harbor') => JSON.stringify({ format: 'trackforge-track', formatVersion: 6,
  track: { id: 'local-1', name, points: [{ x: 0, y: 0 }, { x: 100, y: 50 }] }, signature: { value: 'preserve' } })
function fixture() {
  const rows = new Map<string, { metadata: TrackBackupRevision; content: string }>()
  const readContent = vi.fn((key: string) => requireFixture(rows.get(key)).content)
  const create = vi.fn(async (metadata: TrackBackupRevision, content: string) => {
    const key = `${metadata.trackId}:${metadata.revision}`
    if (!rows.has(key)) rows.set(key, { metadata, content })
  })
  const store = new TrackBackups({
    read: async (id, revision) => rows.get(`${id}:${revision}`)?.metadata ?? null,
    readRevision: async (id, revision) => {
      const key = `${id}:${revision}`
      const row = rows.get(key)
      return row ? { metadata: row.metadata, readContent: () => readContent(key) } : null
    },
    create,
    list: async userId => ({ items: [...rows.values()].map(row => row.metadata).filter(item => item.userId === userId) }),
  })
  return { store, rows, create, readContent }
}

it('preserves exact bytes, separates users and creates immutable revisions', async () => {
  const { store, rows } = fixture()
  const content = track()
  const [first, retry] = await Promise.all([store.save('111', content, 1), store.save('111', content, 2)])
  expect(first).toEqual(retry)
  expect(first.revision).toBe(digest(content))
  const next = await store.save('111', track('Rally'), 3)
  expect(next.trackId).toBe(first.trackId)
  expect(next.revision).not.toBe(first.revision)
  expect(await store.restore('111', first.trackId, first.revision)).toBe(content)
  const other = await store.save('222', content, 4)
  expect(other.trackId).not.toBe(first.trackId)
  expect(rows.size).toBe(3)
})

it('does not decompress payloads for another account or invalid identifiers', async () => {
  const { store, readContent } = fixture()
  const saved = await store.save('111', track(), 1)
  readContent.mockClear()
  await expect(store.restore('222', saved.trackId, saved.revision)).rejects.toMatchObject({ status: 404 })
  await expect(store.restore('111', '../escape', saved.revision)).rejects.toMatchObject({ status: 404 })
  expect(readContent).not.toHaveBeenCalled()
})

it('retries an atomic create after failure and detects corrupted payloads', async () => {
  const { store, create, rows } = fixture()
  create.mockRejectedValueOnce(Error('temporary database outage'))
  await expect(store.save('111', track(), 1)).rejects.toThrow('outage')
  expect(rows.size).toBe(0)
  const saved = await store.save('111', track(), 2)
  expect(rows.size).toBe(1)
  requireFixture(rows.get(`${saved.trackId}:${saved.revision}`)).content = 'corrupt'
  await expect(store.restore('111', saved.trackId, saved.revision)).rejects.toThrow('corrupted')
})

it('rejects invalid envelopes and oversized inputs, preserves signed replies', () => {
  expect(() => describeBackup('111', 'x'.repeat(MAX_TRACK_CHARS + 1), 1)).toThrow('large')
  expect(() => describeBackup('111', '{}', 1)).toThrow('envelope')
  const reply = JSON.stringify({ format: 'trackforge-track-reply', formatVersion: 1, original: track(), creatorChallenge: {} })
  expect(describeBackup('111', reply, 1).revision).toBe(digest(reply))
  expect(describeBackup('111', reply, 1).trackId).toBe(describeBackup('111', track(), 1).trackId)
})

it('separates ranked categories by immutable track, physics, build and race setup', () => {
  const base: RankedCategory = { trackId: digest('track'), revision: digest('revision'), physicsVersion: 'v1',
    car: 'blue', difficulty: 'hard', mode: 'normal', routeKind: 'circuit', direction: 'forward', laps: 2, build: 'stock' }
  const variants: RankedCategory[] = [
    { ...base, revision: digest('edited') }, { ...base, physicsVersion: 'v2' }, { ...base, car: 'red' },
    { ...base, difficulty: 'normal' }, { ...base, mode: 'time-trial' }, { ...base, direction: 'reverse' },
    { ...base, laps: 1 }, { ...base, build: digest('custom') }, { ...base, trackId: digest('other') },
  ]
  expect(new Set([base, ...variants].map(leaderboardIdentity)).size).toBe(variants.length + 1)
  expect(() => leaderboardIdentity({ ...base, routeKind: 'point-to-point' })).toThrow()
})

it('lists only the authenticated account and refuses unexpected metadata', async () => {
  const { store } = fixture()
  await store.save('111', track(), 1)
  await store.save('222', track(), 2)
  expect((await store.list('111')).items.map(item => item.userId)).toEqual(['111'])
  expect((await store.list('333')).items).toEqual([])
})

it('backs up both splitter envelopes and refuses unknown versions', async () => {
  const { splitStage } = await import('../../../../tests/fixtures/splitStage.js')
  const backup = (formatVersion: number) => JSON.stringify({ format: 'trackforge-track', formatVersion, track: splitStage() })
  for (const version of [7, 8]) expect(describeBackup('111', backup(version), 1).revision).toBe(digest(backup(version)))
  expect(() => describeBackup('111', backup(9), 1)).toThrow('envelope')
})
