import { expect, it, vi } from 'vitest'
import { PersonalSync } from '@/application/progression/personalSync'
import { personalHash, type CloudProgressPort, type PersonalSyncItem } from '@/application/progression/cloudProgress'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack } from '@/domain/track/trackCodec'

const id = asTrackId('personal-track')
const base = decodeTrack({ ...createStarterTrack(id, 100), origin: 'local' }, 100)!
function fixture(initial?: Track) {
  let local = initial
  let epoch = 1
  const values = new Map<string, string>()
  const storage = {
    get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => { values.set(key, value); return true },
    remove: (key: string) => { values.delete(key); return true },
  }
  const remote = new Map<string, PersonalSyncItem & { content: string }>()
  const tracks = {
    list: () => local ? [structuredClone(local)] : [],
    find: () => local ? structuredClone(local) : undefined,
    save: vi.fn((track: Track) => { local = structuredClone(track); return true }),
    remove: () => { local = undefined; return true },
  }
  const put = async (content: string) => {
    const hash = await personalHash(content)
    const item = { id: hash, key: id, hash, createdAt: remote.size + 1, content }
    remote.set(hash, item)
    return item
  }
  const uploadPersonal = vi.fn(async (_kind: string, _key: string, content: string) => put(content))
  const downloadPersonal = vi.fn(async (_kind: string, key: string) => remote.get(key)!)
  const listPersonal = vi.fn(async () => ({ items: [...remote.values()] }))
  const cloud = {
    snapshot: () => ({ userId: 'player', trackBackupsAllowed: true, progress: null }),
    accountEpoch: () => epoch, listPersonal, uploadPersonal, downloadPersonal,
  } as unknown as CloudProgressPort
  const scores = { forTrack: () => [], mergeCloudScores: () => true }
  const ghosts = { cloudRuns: () => ({}), mergeCloudRun: () => true }
  const reopen = () => new PersonalSync(cloud, storage, tracks, scores, ghosts, () => true)
  return { reopen, tracks, put, uploadPersonal, downloadPersonal, listPersonal,
    changeEpoch: () => { epoch++ }, current: () => local, edit: (track: Track) => { local = track } }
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
