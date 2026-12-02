import { expect, it, vi } from 'vitest'
import { PersonalSync } from '@/application/progression/personalSync'
import { personalHash, type CloudProgressPort, type PersonalSyncItem, type PersonalSyncKind, type PersonalSyncPage } from '@/application/progression/cloudProgress'
import type { ScoreEntry } from '@/application/ports/storage'
import type { GhostRun } from '@/application/race/ghostReplay'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack } from '@/domain/track/trackCodec'

const id = asTrackId('personal-track')
const base = decodeTrack({ ...createStarterTrack(id, 100), origin: 'local' }, 100)!
function fixture(initial?: Track, recordKind?: 'score' | 'ghost') {
  let local = initial
  let epoch = 1
  let owner = 'player'
  let writable = true
  let sequence = 0
  const ghostKey = id + '|100|0|forward|blue|1'
  const score: ScoreEntry = { car: 'blue', difficulty: 'normal', time: 8, recordedAt: 100 }
  const ghost: GhostRun = { car: 'blue', time: 8, frames: [{ t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null }, { t: 8, x: 1, y: 0, angle: 0, z: 0, structureRunId: null }] }
  const values = new Map<string, string>()
  const storage = {
    get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => { if (!writable && key.includes('manifest')) return false; values.set(key, value); return true },
    remove: (key: string) => { values.delete(key); return true },
  }
  const remote = new Map<string, PersonalSyncItem & { content: string } & { kind: PersonalSyncKind }>()
  const tracks = {
    list: () => local ? [structuredClone(local)] : [],
    find: () => local ? structuredClone(local) : undefined,
    save: vi.fn((track: Track) => { local = structuredClone(track); return true }),
    remove: () => { local = undefined; return true },
  }
  const put = async (content: string, kind: PersonalSyncKind = 'track', key: string = id) => {
    const hash = await personalHash(content)
    const version = ++sequence
    const item = { id: await personalHash(hash + version), key, hash, createdAt: version, content, kind }
    remote.set(kind + ':' + key, item)
    return item
  }
  const uploadPersonal = vi.fn(async (kind: PersonalSyncKind, key: string, content: string) => put(content, kind, key))
  const downloadPersonal = vi.fn(async (kind: PersonalSyncKind, key: string) => {
    const item = [...remote.values()].find(row => row.kind === kind && row.id === key)
    if (!item) throw new Error('Cloud version changed')
    return item
  })
  const listPersonal = vi.fn(async (kind: PersonalSyncKind, _cursor?: string): Promise<PersonalSyncPage> => ({ items: [...remote.values()].filter(row => row.kind === kind) }))
  const cloud = {
    snapshot: () => ({ userId: owner, trackBackupsAllowed: true, personalRecordsAllowed: Boolean(recordKind), progress: null }),
    accountEpoch: () => epoch, listPersonal, uploadPersonal, downloadPersonal,
  } as unknown as CloudProgressPort
  const scores = { forTrack: (trackId: Track['id']) => recordKind === 'score' && trackId === id ? [score] : [], mergeCloudScores: vi.fn(() => true) }
  const ghosts = { cloudRuns: (): Record<string, GhostRun> => recordKind === 'ghost' ? { [ghostKey]: ghost } : {}, mergeCloudRun: vi.fn(() => true) }
  const reopen = () => new PersonalSync(cloud, storage, tracks, scores, ghosts, () => true)
  return { reopen, tracks, put, uploadPersonal, downloadPersonal, listPersonal, scores, ghosts, ghostKey, values,
    changeEpoch: () => { epoch++ }, changeOwner: (value: string) => { owner = value; epoch++ },
    setWritable: (value: boolean) => { writable = value }, current: () => local, edit: (track: Track) => { local = track } }
}

it('recovers a missing track even with a prior checkpoint without uploading or re-enabling automatic sync', async () => {
  const f = fixture(base)
  const sync = f.reopen()
  await sync.sync(true)
  f.tracks.remove()
  sync.disable()
  const reopened = f.reopen()
  await reopened.sync(true, true)
  expect(f.current()?.id).toBe(id)
  expect(f.uploadPersonal).toHaveBeenCalledTimes(1)
  expect(reopened.enabled()).toBe(false)
})

it('does not overwrite dirty local data when explicitly recovering', async () => {
  const f = fixture({ ...base, name: 'Local edit' })
  await f.put(JSON.stringify(base))
  await expect(f.reopen().sync(true, true)).resolves.toContain('1 track conflict(s)')
  expect(f.current()?.name).toBe('Local edit')
  expect(f.tracks.save).not.toHaveBeenCalled()
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('recovers a lost upload acknowledgement before pushing subsequent edits after restart', async () => {
  const f = fixture(base)
  f.uploadPersonal.mockImplementationOnce(async (_kind, _key, content) => {
    await f.put(content)
    throw new Error('Lost acknowledgement')
  })
  await expect(f.reopen().sync(true)).rejects.toThrow('Lost acknowledgement')
  f.edit({ ...base, name: 'New local edit' })
  await expect(f.reopen().sync()).resolves.toContain('1 uploaded')
  expect(f.current()?.name).toBe('New local edit')
  expect(f.uploadPersonal).toHaveBeenCalledTimes(2)
  expect(f.uploadPersonal).toHaveBeenNthCalledWith(1, 'track', id, JSON.stringify(base), undefined, null)
  expect(f.uploadPersonal).toHaveBeenNthCalledWith(2, 'track', id, JSON.stringify(f.current()), undefined, await personalHash(JSON.stringify(base)))
})

it('discards results after an auth epoch change even when the same user signs back in', async () => {
  const f = fixture()
  await f.put(JSON.stringify(base))
  f.downloadPersonal.mockImplementationOnce(async () => {
    f.changeEpoch()
    return { ...(await f.put(JSON.stringify(base))) }
  })
  await expect(f.reopen().sync(true, true)).rejects.toThrow('account or screen changed')
  expect(f.tracks.save).not.toHaveBeenCalled()
})

it.each(['score', 'ghost'] as const)('checkpoints %s before transmission and reads back a lost acknowledgement after restart', async kind => {
  const f = fixture(base, kind)
  await f.put(JSON.stringify(base))
  const key = kind === 'score' ? id : f.ghostKey
  f.uploadPersonal.mockImplementationOnce(async (sentKind, sentKey, content) => {
    expect(sentKind).toBe(kind)
    expect(sentKey).toBe(key)
    const manifest = JSON.parse(f.values.get('trackforge-personal-sync-manifest-v1:player')!)
    expect(manifest.pendingWrites[kind][key]).toBe(await personalHash(content))
    await f.put(content, sentKind, sentKey)
    throw new Error('Lost acknowledgement')
  })
  await expect(f.reopen().sync(true)).rejects.toThrow('Lost acknowledgement')
  await expect(f.reopen().sync()).resolves.toContain('0 uploaded')
  expect(f.uploadPersonal).toHaveBeenCalledOnce()
  const manifest = JSON.parse(f.values.get('trackforge-personal-sync-manifest-v1:player')!)
  expect(manifest.pendingWrites[kind]).toEqual({})
})

it('does not upload or apply an incomplete paginated listing; restart obtains the complete listing', async () => {
  const f = fixture()
  const remote = await f.put(JSON.stringify(base))
  f.listPersonal.mockResolvedValueOnce({ items: [remote], cursor: 'next' })
    .mockRejectedValueOnce(new Error('Page unavailable'))
  await expect(f.reopen().sync(true)).rejects.toThrow('Page unavailable')
  expect(f.tracks.save).not.toHaveBeenCalled()
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  await expect(f.reopen().sync()).resolves.toContain('1 restored')
  expect(f.current()?.id).toBe(id)
})

it('never transmits a new snapshot if its durable checkpoint cannot be written', async () => {
  const f = fixture(base)
  f.setWritable(false)
  await expect(f.reopen().sync(true)).rejects.toThrow('Could not save sync checkpoint')
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  expect(f.current()).toEqual(base)
  f.setWritable(true)
  await expect(f.reopen().sync()).resolves.toContain('1 uploaded')
})

it('keeps local edits and a newer cloud version separate after another device changes the same track', async () => {
  const f = fixture(base)
  await f.reopen().sync(true)
  f.edit({ ...base, name: 'Local edit' })
  const remote = await f.put(JSON.stringify({ ...base, name: 'Other device edit' }))
  await expect(f.reopen().sync()).resolves.toContain('1 track conflict(s)')
  expect(f.current()?.name).toBe('Local edit')
  expect(f.uploadPersonal).toHaveBeenCalledOnce()
  expect(f.downloadPersonal).toHaveBeenLastCalledWith('track', remote.id, undefined)
})

it('coalesces same-account requests without attaching a different owner or recovery mode', async () => {
  const f = fixture(base)
  const sync = f.reopen()
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  f.listPersonal.mockImplementationOnce(async () => { await gate; return { items: [] } })
  const first = sync.sync(true)
  expect(sync.sync()).toBe(first)
  await expect(sync.sync(true, true)).rejects.toThrow('already in progress')
  f.changeOwner('other')
  await expect(sync.sync(true)).rejects.toThrow('already in progress')
  const rejected = expect(first).rejects.toThrow('account or screen changed')
  release?.()
  await rejected
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  expect(sync.enabled()).toBe(false)
})


it('persists verified owner consent before any upload and does not transfer it to another account', async () => {
  const f = fixture(base)
  const sync = f.reopen()
  expect(sync.enabled()).toBe(false)
  expect(() => sync.enable('other')).toThrow('Cloud account changed')
  sync.enable('player')
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  expect(f.reopen().enabled()).toBe(true)
  await f.reopen().sync()
  expect(f.uploadPersonal).toHaveBeenCalledOnce()
  f.changeOwner('other')
  expect(f.reopen().enabled()).toBe(false)
  f.changeOwner('player')
  sync.disable()
  expect(f.reopen().enabled()).toBe(false)
})
