import { requireFixture } from '../fixtures/requireFixture'
import { expect, it, vi } from 'vitest'
import { canonicalChallengeTrack } from '@/application/library/canonicalChallengeTrack'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { createInboxRetirement, INBOX_RETIREMENTS_KEY } from '@/application/library/inboxTrackRetirements'
import type { ReceivedChallengeGhost, ReceivedChallengeGhostStore } from '@/application/library/receivedChallengeGhosts'
import { PersonalSync } from '@/application/progression/personalSync'
import { personalHash, type CloudProgressPort, type PersonalSyncItem, type PersonalSyncKind, type PersonalSyncPage } from '@/application/progression/cloudProgress'
import type { PersonalSyncWrite } from '@/application/progression/cloudProgressWire'
import type { ScoreEntry, TrackStore } from '@/application/ports/storage'
import { ghostRaceKey, type GhostRun } from '@/application/race/ghostReplay'
import type { SyncGhostStore } from '@/application/progression/personalSyncReconciliation'
import { BrowserGhostRepository } from '@/infrastructure/storage/ghostRepository'
import { BrowserScoreRepository } from '@/infrastructure/storage/scoreRepository'
import type { SyncScoreStore } from '@/application/progression/personalSyncRun'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack } from '@/domain/track/trackCodec'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { sprint } from '@/domain/race/driftLayouts'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { splitStage } from '../fixtures/splitStage'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'

const id = asTrackId('personal-track')
const base = requireFixture(decodeTrack({ ...createStarterTrack(id, 100), origin: 'local' }, 100))
function fixture(initial?: Track, recordKind?: 'score' | 'ghost' | 'both', emailOnly = false) {
  let local = initial
  const additional: Track[] = []
  let epoch = 1
  let owner = 'player'
  let writable = true
  let driftTrackSync = false
  const legacyDrift = new Set<Track['id']>()
  let sequence = 0
  let remoteRetirements: NonNullable<PersonalSyncPage['retirements']> = []
  let trackRevision = 0, scoreRevision = 0, ghostRevision = 0
  const ghostKey = `${id}|100|0|forward|blue|1`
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
    syncRevision: () => trackRevision,
    isLegacyDrift: (trackId: Track['id']) => legacyDrift.has(trackId),
    list: vi.fn(() => [...(local ? [structuredClone(local)] : []), ...structuredClone(additional)]),
    find: (trackId: Track['id']) => {
      const found = local?.id === trackId ? local : additional.find(track => track.id === trackId)
      return found ? structuredClone(found) : undefined
    },
    save: vi.fn((track: Track) => {
      trackRevision++
      if (local?.id === track.id || !local) {
        local = structuredClone(track)
        return true
      }
      const index = additional.findIndex(item => item.id === track.id)
      if (index < 0) additional.push(structuredClone(track))
      else additional[index] = structuredClone(track)
      return true
    }),
    remove: () => { local = undefined; trackRevision++; return true },
  }
  const put = async (content: string, kind: PersonalSyncKind = 'track', key: string = id, drift?: true) => {
    const hash = await personalHash(content)
    const version = ++sequence
    const item = { id: await personalHash(hash + version), key, hash, createdAt: version, content, kind, ...(drift ? { drift } : {}) }
    remote.set(`${kind}:${key}`, item)
    return item
  }
  const uploadPersonal = vi.fn(async (kind: PersonalSyncKind, key: string, content: string, _signal?: AbortSignal, write?: PersonalSyncWrite) =>
    put(content, kind, key, write && typeof write === 'object' ? true : undefined))
  const downloadPersonal = vi.fn(async (kind: PersonalSyncKind, key: string) => {
    const item = [...remote.values()].find(row => row.kind === kind && row.id === key)
    if (!item) throw new Error('Cloud version changed')
    return item
  })
  const listPersonal = vi.fn(async (kind: PersonalSyncKind, _cursor?: string): Promise<PersonalSyncPage> => ({
    items: [...remote.values()].filter(row => row.kind === kind && (!row.drift || driftTrackSync)),
    ...(kind === 'track' && driftTrackSync ? { driftTrackSync: 1 } : {}),
    ...(kind === 'track' && remoteRetirements.length ? { retirements: remoteRetirements } : {}),
  }))
  const downloadReceivedReplay = vi.fn<NonNullable<CloudProgressPort['downloadReceivedReplay']>>(async () => { throw new Error('Unexpected received replay download') })
  const cloud = {
    emailOnly,
    snapshot: () => ({ userId: owner, trackBackupsAllowed: true, personalRecordsAllowed: Boolean(recordKind), progress: null }),
    accountEpoch: () => epoch, listPersonal, uploadPersonal, downloadPersonal, downloadReceivedReplay,
  } as unknown as CloudProgressPort
  const scores = { syncRevision: () => scoreRevision, forTrack: (trackId: Track['id']) => (recordKind === 'score' || recordKind === 'both') && trackId === id ? [score] : [], mergeCloudScores: vi.fn(() => true) }
  const ghosts = { syncRevision: () => ghostRevision,
    cloudRuns: (): Record<string, GhostRun> => (recordKind === 'ghost' || recordKind === 'both') ? { [ghostKey]: ghost } : {},
    cloudRun: (key: string): GhostRun | null => key === ghostKey && (recordKind === 'ghost' || recordKind === 'both') ? structuredClone(ghost) : null,
    mergeCloudRun: vi.fn(() => true) }
  const received: ReceivedChallengeGhostStore & { syncRevision(): number } = { syncRevision: () => 0, put: vi.fn(async () => undefined), list: async () => [] }
  const reopen = (ghostStore: SyncGhostStore = ghosts, scoreStore: SyncScoreStore = scores, trackStore: TrackStore = tracks) =>
    new PersonalSync(cloud, storage, trackStore, { scores: scoreStore, ghosts: ghostStore, canApply: () => true, reconcileInboxTracks: undefined, receivedGhosts: received })
  return { reopen, storage, tracks, put, uploadPersonal, downloadPersonal, downloadReceivedReplay, listPersonal, scores, ghosts, ghostKey, values, received,
    enableDriftBackup: () => { driftTrackSync = true },
    markLegacyDrift: (trackId: Track['id']) => { legacyDrift.add(trackId) },
    changeEpoch: () => { epoch++ }, changeOwner: (value: string) => { owner = value; epoch++ },
    setWritable: (value: boolean) => { writable = value }, current: () => local, edit: (track: Track) => { local = track; trackRevision++ }, addTrack: (track: Track) => { additional.push(track); trackRevision++ },
    touchScore: () => { scoreRevision++ }, touchGhost: () => { ghostRevision++ },
    setRemoteRetirements: (rows: NonNullable<PersonalSyncPage['retirements']>) => { remoteRetirements = rows } }
}

const ghostSetup = { car: 'blue' as const, laps: 1 }

it('keeps Drift courses and their records out of private backup until the server negotiates support', async () => {
  const drift: Track = { ...base, drift: { laps: 1, seconds: 25 } }
  const f = fixture(drift, 'both')
  const remoteDrift = { ...drift, id: asTrackId('another-drift') }
  await f.put(JSON.stringify(remoteDrift), 'track', remoteDrift.id)
  await f.put(JSON.stringify(base), 'track', id)
  await f.reopen().sync(true)
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  expect(f.tracks.save).not.toHaveBeenCalled()
  expect(f.current()).toEqual(drift)
})

it('backs up deliberately saved Drift after capability negotiation and restores it as Drift', async () => {
  const track: Track = { ...trackFromDriftLayout(sprint, 'Saved Drift'), id, origin: 'local', updatedAt: 200 }
  const f = fixture(track)
  const oldId = asTrackId('legacy-drift')
  f.addTrack({ ...track, id: oldId })
  f.markLegacyDrift(oldId)
  const sync = f.reopen()
  await sync.sync(true)
  expect(f.uploadPersonal).not.toHaveBeenCalled()

  f.enableDriftBackup()
  await sync.sync(true)
  expect(f.uploadPersonal).toHaveBeenCalledOnce()
  const [, key, content] = requireFixture(f.uploadPersonal.mock.calls[0])
  expect(key).toBe(track.id)
  expect(JSON.parse(content)).toMatchObject({ drift: track.drift, roadLayout: { version: 2 } })
  expect(JSON.parse(content)).not.toHaveProperty('points')

  const recovered = fixture()
  recovered.enableDriftBackup()
  await recovered.put(content, 'track', key, true)
  await recovered.reopen().sync(true, true)
  expect(recovered.current()).toMatchObject({ id: track.id, drift: track.drift, name: track.name })
})

it.each([false, true])('preserves a conflicting legacy/regular course when restoring Drift (legacy: %s)', async legacy => {
  const drift: Track = { ...trackFromDriftLayout(sprint, 'Remote Drift'), id, origin: 'local' }
  const local = legacy ? { ...drift, name: 'Unpromoted' } : base
  const f = fixture(local)
  f.enableDriftBackup()
  if (legacy) f.markLegacyDrift(id)
  await f.put(JSON.stringify(encodeStoredCourse(drift)), 'track', id, true)
  expect(await f.reopen().sync(true, true)).toContain('1 track conflict')
  expect(f.current()).toEqual(local)
  expect(f.tracks.save).not.toHaveBeenCalled()
})

it('restores a backed-up unfinished Drift draft for editing', async () => {
  const drift: Track = { ...trackFromDriftLayout(sprint, 'Unfinished'), id, origin: 'local', points: [] }
  const f = fixture()
  f.enableDriftBackup()
  await f.put(JSON.stringify(encodeStoredCourse(drift)), 'track', id, true)
  await f.reopen().sync(true, true)
  expect(f.current()).toMatchObject({ id, drift: drift.drift, points: [], name: 'Unfinished' })
})

it('recovers deleted Drift only on explicit recovery and restores the original ID once', async () => {
  const drift = requireFixture(decodeTrack({ ...trackFromDriftLayout(sprint, 'Deleted Drift'), id, origin: 'local' }, 100))
  const f = fixture()
  f.enableDriftBackup()
  await f.put(JSON.stringify(encodeStoredCourse(drift)), 'track', id, true)
  const restoreDeletedDrift = vi.fn((restored: Track, _owner: string) => { f.edit(restored); return true })
  const sync = f.reopen(undefined, undefined, {
    ...f.tracks, save: () => false, failureReason: () => 'drift_track_deleted', restoreDeletedDrift,
  })
  sync.enable('player')

  expect(await sync.sync()).toBe('Cloud sync: 0 uploaded, 0 restored.')
  expect(restoreDeletedDrift).not.toHaveBeenCalled()
  expect(f.current()).toBeUndefined()
  expect(await sync.sync(true)).toBe('Cloud sync: 0 uploaded, 0 restored.')
  expect(restoreDeletedDrift).not.toHaveBeenCalled()
  expect(await sync.sync(true, true)).toBe('Cloud sync: 0 uploaded, 1 restored.')
  expect(restoreDeletedDrift).toHaveBeenCalledWith(expect.objectContaining({ id, drift: drift.drift }), 'player')
  expect(await sync.sync(true, true)).toBe('Cloud sync: 0 uploaded, 0 restored.')
  expect(restoreDeletedDrift).toHaveBeenCalledOnce()
  expect(f.tracks.list()).toEqual([expect.objectContaining({ id, name: drift.name })])
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('merges previously seen cloud records before replacing them after local score loss', async () => {
  const f = fixture(base, 'score')
  const first = new BrowserScoreRepository(f.storage)
  const best: ScoreEntry = { car: 'blue', difficulty: 'normal', time: 42, recordedAt: 100 }
  expect(first.record(id, best)).toBe(true)
  await f.reopen(undefined, first).sync(true)
  expect(first.removeTrack(id)).toBe(true)
  const reopened = new BrowserScoreRepository(f.storage)
  const slower = { ...best, time: 58, recordedAt: 200 }
  expect(reopened.record(id, slower)).toBe(true)
  f.uploadPersonal.mockClear()
  await f.reopen(undefined, reopened).sync()
  expect(reopened.forTrack(id)).toEqual([best, slower])
  expect(f.uploadPersonal).toHaveBeenCalledWith('score', id, JSON.stringify(reopened.forTrack(id)), undefined, expect.any(String))

  f.downloadPersonal.mockClear()
  await f.reopen(undefined, reopened).sync()
  expect(f.downloadPersonal).not.toHaveBeenCalled()
})

it('does not report a clean library when score storage is unreadable', async () => {
  const f = fixture(base, 'score')
  const sync = f.reopen(undefined, { ...f.scores, forSync() { throw new Error('Scores unavailable') } })
  await expect(sync.sync(true)).rejects.toThrow('Scores unavailable')
  expect(sync.needsSync()).toBe(true)
  expect(f.uploadPersonal.mock.calls.some(([kind]) => kind === 'score')).toBe(false)
})

it('rechecks the actual score upload if a different tab writes during another download', async () => {
  const f = fixture(base, 'score')
  const first = new BrowserScoreRepository(f.storage)
  const second = new BrowserScoreRepository(f.storage)
  const best: ScoreEntry = { car: 'blue', difficulty: 'normal', time: 42, recordedAt: 100 }
  expect(first.record(id, best)).toBe(true)
  await f.reopen(undefined, first).sync(true)
  expect(second.removeTrack(id)).toBe(true)
  const other = await f.put('[]', 'score', 'other-track')
  const slower = { ...best, time: 58, recordedAt: 200 }
  f.downloadPersonal.mockImplementationOnce(async () => other)
  const sync = f.reopen(undefined, first)
  let written = false
  await sync.sync(false, false, undefined, (_fraction, label) => {
    if (!written && label.startsWith('Checking records ·')) {
      written = true
      expect(second.record(id, slower)).toBe(true)
    }
  })
  expect(written).toBe(true)
  expect(second.forTrack(id)).toEqual([best, slower])
  expect(f.uploadPersonal).toHaveBeenLastCalledWith('score', id, JSON.stringify(second.forTrack(id)), undefined, expect.any(String))
})

it('synchronizes splitter geometry under a versioned layout and acknowledges the restored copy', async () => {
  const split = requireFixture(decodeTrack({ ...splitStage(), id, origin: 'local' }, 100))
  const source = fixture(split)
  await source.reopen().sync(true)
  const content = requireFixture(source.uploadPersonal.mock.calls.find(([kind]) => kind === 'track')?.[2])
  const stored: unknown = JSON.parse(content)
  expect(stored).not.toHaveProperty('points')
  expect(stored).toHaveProperty('roadLayout.version', 1)

  const target = fixture()
  await target.put(content)
  await target.reopen().sync(true)
  expect(target.current()).toEqual(split)
  expect(target.uploadPersonal).not.toHaveBeenCalled()
})

it('syncs both compact environment layers and acknowledges the restored copy', async () => {
  const track = requireFixture(decodeTrack({
    ...splitStage(), id, origin: 'local', sceneryZones: zoneLayer('rocky'),
    cityscapeAppearance: { sceneryZones: zoneLayer('city-industrial') },
  }, 100))
  const source = fixture(track)
  await source.reopen().sync(true)
  const content = requireFixture(source.uploadPersonal.mock.calls.find(([kind]) => kind === 'track')?.[2])
  expect(JSON.parse(content)).toMatchObject({
    roadLayout: { version: 1 }, sceneryZones: { version: 1 }, cityscapeAppearance: { sceneryZones: { version: 1 } },
  })
  const target = fixture()
  await target.put(content)
  await target.reopen().sync(true)
  expect(target.current()).toEqual(track)
  expect(target.uploadPersonal).not.toHaveBeenCalled()
})

function ghostFrames(time: number) {
  return [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: time, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
  ]
}

it('preserves the cloud best when an evicted ghost is replaced by a slower run after restart', async () => {
  const f = fixture(undefined, 'ghost')
  const key = ghostRaceKey(base, ghostSetup)
  const ghosts = new BrowserGhostRepository(f.storage)
  expect(ghosts.record(base, ghostSetup, 42, ghostFrames(42))).toBe(true)
  await f.reopen(ghosts).sync(true)
  for (let index = 0; index < 20; index++) {
    const other = { ...base, id: asTrackId(`other-ghost-${index}`) }
    expect(ghosts.record(other, ghostSetup, 50, ghostFrames(50))).toBe(true)
  }
  const reopened = new BrowserGhostRepository(f.storage)
  expect(reopened.load(base, ghostSetup)).toBeNull()
  await f.reopen(reopened).sync()
  expect(f.downloadPersonal).not.toHaveBeenCalled()

  expect(reopened.record(base, ghostSetup, 58, ghostFrames(58))).toBe(true)
  f.uploadPersonal.mockClear()
  f.downloadPersonal.mockClear()
  const sync = f.reopen(reopened)
  await sync.sync()
  expect(sync.diagnostics('player')?.kinds.ghost.downloadReasons.ghostComparison).toBe(1)
  expect(f.downloadPersonal.mock.calls.filter(([kind]) => kind === 'ghost')).toHaveLength(1)
  expect(f.uploadPersonal.mock.calls.filter(([, sentKey]) => sentKey === key)).toEqual([])
  expect(reopened.load(base, ghostSetup)?.time).toBe(42)

  f.downloadPersonal.mockClear()
  await f.reopen(new BrowserGhostRepository(f.storage)).sync()
  expect(f.downloadPersonal).not.toHaveBeenCalled()

  expect(reopened.record(base, ghostSetup, 37, ghostFrames(37))).toBe(true)
  await f.reopen(reopened).sync()
  expect(f.uploadPersonal).toHaveBeenCalledWith('ghost', key, JSON.stringify(reopened.load(base, ghostSetup)), undefined, expect.any(String))
})

it('keeps the cloud best and retries restoration when ghost storage is full', async () => {
  const f = fixture(undefined, 'ghost')
  const key = ghostRaceKey(base, ghostSetup)
  const ghosts = new BrowserGhostRepository(f.storage)
  const fast = { car: ghostSetup.car, time: 42, frames: ghostFrames(42) }
  const remote = await f.put(JSON.stringify(fast), 'ghost', key)
  await f.reopen(ghosts).sync(true)

  expect(f.storage.remove('trackforge-ghost-runs-v2')).toBe(true)
  expect(ghosts.record(base, ghostSetup, 58, ghostFrames(58))).toBe(true)
  const reopened = new BrowserGhostRepository(f.storage)
  const save = f.storage.set
  const storageWrite = vi.spyOn(f.storage, 'set').mockImplementation((key, value) =>
    key === 'trackforge-ghost-runs-v2' ? false : save(key, value))
  await expect(f.reopen(reopened).sync()).rejects.toThrow('device storage may be full')
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  expect(reopened.load(base, ghostSetup)?.time).toBe(58)

  storageWrite.mockRestore()
  await f.reopen(reopened).sync()
  expect(f.downloadPersonal).toHaveBeenLastCalledWith('ghost', remote.id, undefined, key)
  expect(reopened.load(base, ghostSetup)).toEqual(fast)
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('retains the faster retired ghost at its canonical key after the local replay is lost', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const alias = await createInboxRetirement(legacy, canonical)
  const legacyKey = ghostRaceKey(legacy, ghostSetup)
  const canonicalKey = ghostRaceKey(canonical, ghostSetup)
  const f = fixture(canonical, 'ghost')
  f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [legacy.id]: alias }))
  const fast = { car: ghostSetup.car, time: 42, frames: ghostFrames(42) }
  const remote = await f.put(JSON.stringify(fast), 'ghost', legacyKey)
  const ghosts = new BrowserGhostRepository(f.storage)
  await f.reopen(ghosts).sync(true)
  expect(ghosts.load(canonical, ghostSetup)).toEqual(fast)

  expect(f.storage.remove('trackforge-ghost-runs-v2')).toBe(true)
  const reopened = new BrowserGhostRepository(f.storage)
  expect(reopened.record(canonical, ghostSetup, 58, ghostFrames(58))).toBe(true)
  f.uploadPersonal.mockClear()
  f.downloadPersonal.mockClear()
  await f.reopen(reopened).sync()
  expect(reopened.load(canonical, ghostSetup)).toEqual(fast)
  expect(f.downloadPersonal).toHaveBeenCalledWith('ghost', remote.id, undefined, legacyKey)
  expect(f.downloadPersonal.mock.calls.filter(([kind]) => kind === 'ghost')).toHaveLength(1)
  expect(f.uploadPersonal.mock.calls.filter(([, sentKey]) => sentKey === canonicalKey || sentKey === legacyKey)).toEqual([])

  // A leftover replay under a retired key must also respect the backed-up best.
  expect(reopened.record(legacy, ghostSetup, 60, ghostFrames(60))).toBe(true)
  f.downloadPersonal.mockClear()
  await f.reopen(reopened).sync()
  expect(f.downloadPersonal).toHaveBeenCalledWith('ghost', remote.id, undefined, legacyKey)
  expect(reopened.load(canonical, ghostSetup)).toEqual(fast)
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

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
    const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
    expect(manifest.pendingWrites[kind][key]).toBe(await personalHash(content))
    await f.put(content, sentKind, sentKey)
    throw new Error('Lost acknowledgement')
  })
  await expect(f.reopen().sync(true)).rejects.toThrow('Lost acknowledgement')
  await expect(f.reopen().sync()).resolves.toContain('0 uploaded')
  expect(f.uploadPersonal).toHaveBeenCalledOnce()
  const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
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
  expect(f.tracks.find(id)?.id).toBe(id)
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
  expect(f.downloadPersonal).toHaveBeenLastCalledWith('track', remote.id, undefined, remote.key)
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

it('resumes browser sync on sign-in without automatically sharing a previous player’s local library', async () => {
  const f = fixture(base, 'both', true)
  const first = f.reopen()
  first.enable('player')
  expect(first.enabled()).toBe(true)
  first.disable()
  f.changeOwner('another')
  const other = f.reopen()
  other.enable('another')
  expect(other.enabled()).toBe(false)
  await other.sync()
  expect(f.listPersonal).not.toHaveBeenCalled()
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  f.changeOwner('player')
  const original = f.reopen()
  original.enable('player')
  await original.sync()
  expect(f.uploadPersonal).toHaveBeenCalled()
})

it('continues safe sync after one item is rejected as too large without acknowledging it', async () => {
  const f = fixture(undefined, 'both')
  const oversizedId = asTrackId('oversized-track')
  const oversized = requireFixture(decodeTrack({ ...createStarterTrack(oversizedId, 100), origin: 'local', name: 'Oversized' }, 100))
  f.addTrack(oversized)
  f.addTrack(base)
  const conflictId = asTrackId('conflicted-track')
  const localConflict = requireFixture(decodeTrack({ ...createStarterTrack(conflictId, 100), origin: 'local', name: 'Local version' }, 100))
  const cloudConflict = { ...localConflict, name: 'Cloud version' }
  f.addTrack(localConflict)
  await f.put(JSON.stringify(cloudConflict), 'track', conflictId)
  f.uploadPersonal.mockImplementation(async (kind, key, content) => {
    if (kind === 'track' && key === oversizedId) throw new CloudHttpError('http', 413)
    return f.put(content, kind, key)
  })

  const failure = await f.reopen().sync(true).then(() => null, error => error)
  expect(failure).toBeInstanceOf(Error)
  const message = failure instanceof Error ? failure.message : ''
  expect(message).toContain('Cloud sync partially completed: 3 uploaded, 0 restored.')
  expect(message).toContain('1 track conflict(s); local and cloud edits retained separately; manual resolution required.')
  expect(message).toContain('HTTP 413 prevented uploading 1 track item(s)')
  expect(message).not.toContain(oversizedId)
  expect(message).not.toContain(conflictId)

  expect(f.uploadPersonal).toHaveBeenCalledWith('track', id, JSON.stringify(base), undefined, null)
  expect(f.uploadPersonal).toHaveBeenCalledWith('score', id, JSON.stringify([{ car: 'blue', difficulty: 'normal', time: 8, recordedAt: 100 }]), undefined, null)
  expect(f.uploadPersonal).toHaveBeenCalledWith('ghost', f.ghostKey, expect.any(String), undefined, null)
  expect(f.tracks.find(id)?.id).toBe(id)
  expect(f.tracks.find(oversizedId)).toEqual(oversized)
  expect(f.tracks.find(conflictId)?.name).toBe('Local version')
  expect(f.uploadPersonal.mock.calls.filter(([, key]) => key === oversizedId)).toHaveLength(1)
  const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
  expect(manifest.pendingWrites.track[oversizedId]).toBeUndefined()
  expect(manifest.seen).toHaveLength(3)
})

async function legacyChallengeForRecovery(): Promise<Track> {
  const keys = await createTrackSigningKey()
  const content = await serializeSignedTrack({ ...base, creatorChallenge: { car: 'blue', laps: 1, time: 5, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 5, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
  ] } }, async () => keys)
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok || !parsed.signedSource) throw new Error('Expected signed challenge')
  return { ...parsed.track, id, origin: 'imported', signedSource: parsed.signedSource,
    inboxChallengeOrigin: { owner: 'player', id: `1796688000000:${'a'.repeat(64)}` } }
}

it('preserves an exact legacy replay before acknowledging a matching canonical row', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(canonicalChallengeTrack(legacy))
  await f.put(JSON.stringify(legacy))
  await f.reopen().sync(true, true)
  expect(f.received.put).toHaveBeenCalledWith({ owner: 'player', trackId: id, messageId: requireFixture(legacy.inboxChallengeOrigin).id, content: legacy.signedSource })
  expect(f.tracks.save).not.toHaveBeenCalled()
})

it('restores the replay of a retired row without resurrecting its track', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const f = fixture(canonical)
  f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [id]: await createInboxRetirement(legacy, canonical) }))
  await f.put(JSON.stringify(legacy))
  await f.reopen().sync(true, true)
  expect(f.received.put).toHaveBeenCalledWith({ owner: 'player', trackId: canonical.id, messageId: requireFixture(legacy.inboxChallengeOrigin).id, content: legacy.signedSource })
  expect(f.tracks.find(id)).toBeUndefined()
})

it('does not upload another account’s legacy private challenge', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(legacy)
  f.changeOwner('other')
  await f.reopen().sync(true)
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('keeps scores and replays for another account’s private challenge out of sync', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(legacy, 'both')
  const ghosts = new BrowserGhostRepository(f.storage)
  const stage = { ...legacy, id: asTrackId('private|stage'), routeKind: 'point-to-point' as const }
  const unrelated = { ...base, id: asTrackId(`${id}-other`) }
  f.addTrack(stage)
  f.addTrack(unrelated)
  for (const track of [legacy, stage, unrelated]) {
    expect(ghosts.record(track, ghostSetup, 42, ghostFrames(42))).toBe(true)
  }
  f.changeOwner('other')
  await f.reopen(ghosts).sync(true)
  expect(f.uploadPersonal.mock.calls.map(([kind, key]) => [kind, key])).toEqual([
    ['track', unrelated.id], ['ghost', ghostRaceKey(unrelated, ghostSetup)],
  ])
  f.changeOwner('player')
  f.uploadPersonal.mockClear()
  await f.reopen(ghosts).sync(true)
  expect(f.uploadPersonal.mock.calls.map(([kind, key]) => [kind, key])).toEqual(expect.arrayContaining([
    ['score', id], ['ghost', ghostRaceKey(legacy, ghostSetup)], ['ghost', ghostRaceKey(stage, ghostSetup)],
  ]))
})

it('does not merge private records into another player’s challenge during recovery', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(legacy, 'both')
  await f.put('[]', 'score', legacy.id)
  await f.put(JSON.stringify(Object.values(f.ghosts.cloudRuns())[0]), 'ghost', ghostRaceKey(legacy, ghostSetup))
  f.changeOwner('other')
  await f.reopen().sync(true, true)
  expect(f.scores.mergeCloudScores).not.toHaveBeenCalled()
  expect(f.ghosts.mergeCloudRun).not.toHaveBeenCalled()
})

it.each(['local', 'cloud'])('does not route records through a %s alias to a private track owned by someone else', async source => {
  const legacy = await legacyChallengeForRecovery()
  const target = { ...legacy, id: asTrackId('shared-id') }
  const alias = await createInboxRetirement(legacy, target)
  const foreign = { ...target, inboxChallengeOrigin: { ...requireFixture(legacy.inboxChallengeOrigin), owner: 'other' } }
  const f = fixture(foreign, 'score')
  if (source === 'local') f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [id]: alias }))
  else f.setRemoteRetirements([{ key: id, retirement: alias, sourceHash: await personalHash(JSON.stringify(legacy)), migrated: true }])
  await f.put('[]', 'score', id)
  await f.reopen().sync(true, true)
  expect(f.scores.mergeCloudScores).not.toHaveBeenCalledWith(foreign.id, expect.anything())
  expect(f.scores.mergeCloudScores).toHaveBeenCalledWith(id, [])
})

it('preserves the cloud legacy snapshot during normal sync after local canonicalization', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(canonicalChallengeTrack(legacy))
  await f.put(JSON.stringify(legacy))
  await f.reopen().sync(true)
  await f.reopen().sync(true)
  expect(f.received.put).toHaveBeenCalled()
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('remembers an intentional canonical deletion without repeatedly fetching the legacy source; explicit recovery restores it', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(canonicalChallengeTrack(legacy))
  await f.put(JSON.stringify(legacy))
  await f.reopen().sync(true)
  f.tracks.remove()

  f.downloadPersonal.mockClear()
  await f.reopen().sync()
  expect(f.current()).toBeUndefined()
  expect(f.downloadPersonal).toHaveBeenCalledOnce()
  expect(f.uploadPersonal).not.toHaveBeenCalled()

  await f.reopen().sync()
  expect(f.current()).toBeUndefined()
  expect(f.downloadPersonal).toHaveBeenCalledOnce()
  expect(f.uploadPersonal).not.toHaveBeenCalled()

  await f.reopen().sync(true, true)
  expect(f.current()?.id).toBe(id)
  expect(f.downloadPersonal).toHaveBeenCalledTimes(2)
})

it('downloads records in bounded parallel windows but merges and checkpoints in listing order', async () => {
  const f = fixture(undefined, 'score')
  const rows = await Promise.all(Array.from({ length: 6 }, (_, i) => f.put('[]', 'score', `record-${i}`)))
  // The fixture inserts rows after asynchronous hashing; control listing order explicitly.
  f.listPersonal.mockImplementation(async kind => ({ items: kind === 'score' ? rows : [] }))
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  f.downloadPersonal.mockImplementation(async (_kind, version) => {
    const row = rows.find(item => item.id === version)
    if (!row) throw new Error('Unexpected version')
    if (row === rows[0]) await gate
    return row
  })
  const sync = f.reopen()
  const pending = sync.sync(true, true)
  try {
    await vi.waitFor(() => expect(f.downloadPersonal).toHaveBeenCalledTimes(4))
    expect(f.scores.mergeCloudScores).not.toHaveBeenCalled()
  } finally { release?.() }
  // The empty payloads are successful no-op merges, not restored records.
  await expect(pending).resolves.toContain('0 restored')
  expect(sync.diagnostics('player')?.kinds.score).toMatchObject({ payloadDownloads: 6, unchangedMerges: 6, restored: 0,
    downloadReasons: { explicitRecovery: 6 } })
  expect(f.downloadPersonal).toHaveBeenCalledTimes(6)
  expect(f.scores.mergeCloudScores).toHaveBeenCalledTimes(rows.length)
  for (const [index, row] of rows.entries()) {
    expect(f.scores.mergeCloudScores).toHaveBeenNthCalledWith(index + 1, row.key, [])
  }
  const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
  expect(manifest.seen).toEqual(rows.map(row => row.id))
})

it('checkpoints earlier successful reads but does not apply later reads after a failed version', async () => {
  const f = fixture(undefined, 'score')
  const a = await f.put('[]', 'score', 'first')
  const b = await f.put('[]', 'score', 'second')
  const c = await f.put('[]', 'score', 'third')
  f.downloadPersonal.mockImplementation(async (_kind, version) => {
    if (version === b.id) throw new Error('Version changed')
    return version === a.id ? a : c
  })
  await expect(f.reopen().sync(true, true)).rejects.toThrow('Version changed')
  expect(f.scores.mergeCloudScores).toHaveBeenCalledTimes(1)
  expect(f.scores.mergeCloudScores).toHaveBeenCalledWith(a.key, [])
  expect(f.downloadPersonal).toHaveBeenCalledTimes(3)
  const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
  expect(manifest.seen).toEqual([a.id])
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('marks only an unchanged successful owner-scoped library pass clean', async () => {
  const f = fixture(base, 'both')
  const sync = f.reopen()
  sync.enable('player')
  expect(sync.needsSync()).toBe(true)
  await sync.sync()
  expect(sync.needsSync()).toBe(false)
  f.touchScore()
  expect(sync.needsSync()).toBe(true)
  await sync.sync()
  expect(sync.needsSync()).toBe(false)
  f.touchGhost()
  expect(sync.needsSync()).toBe(true)
  await sync.sync()
  expect(sync.needsSync()).toBe(false)
  f.edit({ ...base, name: 'New edit' })
  expect(sync.needsSync()).toBe(true)
  await sync.sync()
  expect(sync.needsSync()).toBe(false)
  f.changeEpoch()
  expect(sync.needsSync()).toBe(true)
})

it('does not mark a sync clean when a local change happens during the pass', async () => {
  const f = fixture(base, 'both')
  const sync = f.reopen()
  f.listPersonal.mockImplementationOnce(async () => {
    f.touchScore()
    return { items: [] }
  })
  await sync.sync(true)
  expect(sync.needsSync()).toBe(true)
})

it('reconciles only the changed kind after verifying unchanged remote metadata', async () => {
  const f = fixture(base, 'both')
  const sync = f.reopen()
  await sync.sync(true)
  // Observe the new remote versions acknowledged by the initial upload.
  await sync.sync()
  f.tracks.list.mockClear()
  f.listPersonal.mockClear()
  f.downloadPersonal.mockClear()
  await sync.sync()
  expect(f.listPersonal).toHaveBeenCalledTimes(3)
  expect(f.tracks.list).not.toHaveBeenCalled()
  expect(f.downloadPersonal).not.toHaveBeenCalled()
  f.touchScore()
  await sync.sync()
  expect(f.tracks.list).toHaveBeenCalledTimes(1)
  expect(f.downloadPersonal).not.toHaveBeenCalled()
  const changed = { ...base, name: 'Other device edit' }
  await f.put(JSON.stringify(changed))
  await sync.sync()
  expect(f.current()?.name).toBe(changed.name)
  expect(f.downloadPersonal).toHaveBeenCalledWith('track', expect.any(String), undefined, id)
})

it('reuses verified kind checkpoints for manual sync but still sees remote changes', async () => {
  const f = fixture(base, 'both')
  const sync = f.reopen()
  await sync.sync(true)
  await sync.sync(true)
  f.tracks.list.mockClear()
  f.listPersonal.mockClear()
  f.downloadPersonal.mockClear()
  await expect(sync.sync(true)).resolves.toContain('0 uploaded, 0 restored')
  expect(f.listPersonal).toHaveBeenCalledTimes(3)
  expect(f.tracks.list).not.toHaveBeenCalled()
  expect(f.downloadPersonal).not.toHaveBeenCalled()
  const changed = { ...base, name: 'Remote manual sync edit' }
  await f.put(JSON.stringify(changed))
  await sync.sync(true)
  expect(f.current()?.name).toBe(changed.name)
})

it('overlaps metadata listings while waiting for the track listing before applying records', async () => {
  const f = fixture(base, 'both')
  await f.put('[]', 'score', id)
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  f.listPersonal.mockImplementationOnce(async () => {
    await gate
    return { items: [] }
  })
  const pending = f.reopen().sync(true)
  try {
    await vi.waitFor(() => expect(f.listPersonal).toHaveBeenCalledTimes(3))
    expect(f.downloadPersonal).not.toHaveBeenCalled()
    expect(f.scores.mergeCloudScores).not.toHaveBeenCalled()
  } finally { release?.() }
  await pending
  expect(f.scores.mergeCloudScores).toHaveBeenCalledWith(id, [])
})

it('does not reuse incremental checkpoints for explicit recovery or another account epoch', async () => {
  const f = fixture(base, 'both')
  const sync = f.reopen()
  await sync.sync(true)
  await sync.sync()
  f.tracks.list.mockClear()
  f.changeEpoch()
  await sync.sync()
  expect(f.tracks.list).toHaveBeenCalledTimes(3)
  f.downloadPersonal.mockClear()
  await sync.sync(true, true)
  expect(f.downloadPersonal).toHaveBeenCalledTimes(3)
})

it('reconciles unchanged score and ghost versions when the remote retirement graph changes their destination', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const alias = await createInboxRetirement(legacy, canonical)
  const upstream = { ...legacy, id: asTrackId('upstream') }
  const remoteProof = await createInboxRetirement(upstream, legacy)
  const f = fixture(canonical, 'both')
  f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [id]: alias }))
  f.setRemoteRetirements([{ key: upstream.id, retirement: remoteProof, sourceHash: await personalHash(JSON.stringify(upstream)), migrated: true }])
  const score = await f.put('[]', 'score', id)
  const [legacyGhostKey, canonicalGhostKey] = requireFixture(Object.entries(alias.ghostKeys)[0])
  const ghost = await f.put(JSON.stringify(Object.values(f.ghosts.cloudRuns())[0]), 'ghost', legacyGhostKey)
  const sync = f.reopen()
  await sync.sync(true)
  await sync.sync()
  f.downloadPersonal.mockClear()
  f.scores.mergeCloudScores.mockClear()
  f.ghosts.mergeCloudRun.mockClear()
  await sync.sync()
  expect(f.downloadPersonal).not.toHaveBeenCalled()
  // The remote graph no longer pins the old destination; the unchanged
  // local alias is active again and its already-seen payloads must be merged.
  f.setRemoteRetirements([])
  await sync.sync()
  expect(f.downloadPersonal).toHaveBeenCalledWith('score', score.id, undefined, id)
  expect(f.scores.mergeCloudScores).toHaveBeenCalledWith(canonical.id, [])
  expect(f.downloadPersonal).toHaveBeenCalledWith('ghost', ghost.id, undefined, legacyGhostKey)
  expect(f.ghosts.mergeCloudRun).toHaveBeenCalledWith(canonicalGhostKey, expect.any(Object))
})

it('rejects an unmigrated retirement rather than silently losing its replay', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const f = fixture(canonical)
  f.setRemoteRetirements([{ key: legacy.id, sourceHash: await personalHash(JSON.stringify(legacy)),
    retirement: await createInboxRetirement(legacy, canonical) }])
  await expect(f.reopen().sync(true)).rejects.toThrow('Retired track migration is incomplete.')
  expect(f.received.put).not.toHaveBeenCalled()
})

it('overlaps independent ghost uploads with durable pending markers and reconciles uncertain acknowledgements', async () => {
  const f = fixture(undefined, 'ghost')
  const first = requireFixture(Object.values(f.ghosts.cloudRuns())[0])
  const keys = ['first-ghost', 'second-ghost']
  vi.spyOn(f.ghosts, 'cloudRuns').mockReturnValue(Object.fromEntries(keys.map(key => [key, first])))
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  const calls = new Set<string>()
  f.uploadPersonal.mockImplementation(async (kind, key, content) => {
    const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
    expect(manifest.pendingWrites.ghost[key]).toBe(await personalHash(content))
    calls.add(key)
    const item = await f.put(content, kind, key)
    if (key === keys[0]) {
      await gate
      throw new Error('Lost acknowledgement')
    }
    return item
  })
  const pending = f.reopen().sync(true)
  const rejected = expect(pending).rejects.toThrow('Lost acknowledgement')
  try {
    await vi.waitFor(() => expect(calls.size).toBe(2))
  } finally { release?.() }
  await rejected
  const manifest = JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player')))
  expect(Object.keys(manifest.pendingWrites.ghost).sort()).toEqual(keys)
  await expect(f.reopen().sync(true)).resolves.toContain('0 uploaded')
  expect(f.uploadPersonal).toHaveBeenCalledTimes(2)
  expect(JSON.parse(requireFixture(f.values.get('trackforge-personal-sync-manifest-v1:player'))).pendingWrites.ghost).toEqual({})
})

it('restores migrated signed challenge replays without requesting legacy archives, including on a clean device', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const f = fixture(canonical)
  const content = requireFixture(legacy.signedSource)
  const reference = { messageId: requireFixture(legacy.inboxChallengeOrigin).id, hash: await personalHash(content) }
  f.setRemoteRetirements([{ key: legacy.id, sourceHash: await personalHash(JSON.stringify(legacy)),
    retirement: await createInboxRetirement(legacy, canonical), migrated: true, replay: reference }])
  const received: ReceivedChallengeGhost[] = []
  vi.mocked(f.received.put).mockImplementation(async ghost => { received.push(ghost) })
  vi.spyOn(f.received, 'list').mockImplementation(async () => received)
  f.downloadReceivedReplay.mockResolvedValue(content)
  await f.reopen().sync(true)
  expect(f.received.put).toHaveBeenCalledWith({ owner: 'player', trackId: canonical.id, messageId: reference.messageId, content })
  await f.reopen().sync(true)
  expect(f.downloadReceivedReplay).toHaveBeenCalledOnce()
})

it('keeps a migrated retired-ID mapping without a replay or archive download', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const f = fixture(canonical, 'both')
  f.setRemoteRetirements([{ key: legacy.id, sourceHash: await personalHash(JSON.stringify(legacy)),
    retirement: await createInboxRetirement(legacy, canonical), migrated: true }])
  await f.put('[]', 'score', legacy.id)
  await f.reopen().sync(true)
  expect(f.scores.mergeCloudScores).toHaveBeenCalledWith(canonical.id, [])
  expect(f.downloadReceivedReplay).not.toHaveBeenCalled()
})

it('persists reconciliation proofs for canonical tracks and rechecks a missing received replay after restart', async () => {
  const legacy = await legacyChallengeForRecovery()
  const f = fixture(canonicalChallengeTrack(legacy))
  const cached: ReceivedChallengeGhost[] = []
  vi.spyOn(f.received, 'list').mockImplementation(async () => cached)
  vi.mocked(f.received.put).mockImplementation(async ghost => { cached.push(ghost) })
  const remote = await f.put(JSON.stringify(legacy))
  await f.reopen().sync(true)
  expect(cached).toHaveLength(1)
  f.downloadPersonal.mockClear()
  const restarted = f.reopen()
  await expect(restarted.sync()).resolves.toContain('0 restored')
  expect(f.downloadPersonal).not.toHaveBeenCalled()
  expect(f.uploadPersonal).not.toHaveBeenCalled()
  expect(restarted.diagnostics('player')?.kinds.track).toMatchObject({ skippedReconciled: 1, payloadDownloads: 0 })
  expect(restarted.diagnostics('other')).toBeNull()
  cached.length = 0
  const recovery = f.reopen()
  await recovery.sync()
  expect(f.downloadPersonal).toHaveBeenCalledWith('track', remote.id, undefined, id)
  expect(cached).toHaveLength(1)
  expect(recovery.diagnostics('player')?.kinds.track.downloadReasons.reconciliationChanged).toBe(1)
  expect(f.uploadPersonal).not.toHaveBeenCalled()
})

it('skips already reconciled retired scores and ghosts after restart but rechecks a changed destination', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const next = { ...canonical, id: asTrackId('canonical-next') }
  const alias = await createInboxRetirement(legacy, canonical)
  const f = fixture(canonical, 'both')
  f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [id]: alias }))
  const score = await f.put('[]', 'score', id)
  const [legacyGhostKey] = Object.keys(alias.ghostKeys)
  if (!legacyGhostKey) throw new Error('Expected a retired ghost key')
  const ghost = await f.put(JSON.stringify(Object.values(f.ghosts.cloudRuns())[0]), 'ghost', legacyGhostKey)
  await f.reopen().sync(true)
  f.downloadPersonal.mockClear()
  const cloudRuns = vi.spyOn(f.ghosts, 'cloudRuns')
  const cloudRun = vi.spyOn(f.ghosts, 'cloudRun')
  const restarted = f.reopen()
  await restarted.sync()
  expect(f.downloadPersonal.mock.calls.filter(([kind]) => kind !== 'track')).toEqual([])
  expect(cloudRun).toHaveBeenCalledWith(alias.ghostKeys[legacyGhostKey])
  // The bank is still enumerated once for normal upload collection, not again per retired key.
  expect(cloudRuns).toHaveBeenCalledTimes(1)
  expect(restarted.diagnostics('player')?.kinds.score.skippedReconciled).toBe(1)
  expect(restarted.diagnostics('player')?.kinds.ghost.skippedReconciled).toBe(1)

  f.addTrack(next)
  const changedAlias = await createInboxRetirement(legacy, next)
  f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [id]: changedAlias }))
  cloudRuns.mockClear()
  cloudRun.mockClear()
  await f.reopen().sync()
  expect(f.downloadPersonal).toHaveBeenCalledWith('score', score.id, undefined, id)
  expect(f.scores.mergeCloudScores).toHaveBeenCalledWith(next.id, [])
  expect(f.downloadPersonal).toHaveBeenCalledWith('ghost', ghost.id, undefined, legacyGhostKey)
  expect(f.ghosts.mergeCloudRun).toHaveBeenCalledWith(changedAlias.ghostKeys[legacyGhostKey], expect.any(Object))
  expect(cloudRun).toHaveBeenCalledWith(changedAlias.ghostKeys[legacyGhostKey])
  expect(cloudRuns).toHaveBeenCalledTimes(1)
})

it('retains reconciliation compatibility with ghost stores that only expose cloudRuns', async () => {
  const legacy = await legacyChallengeForRecovery()
  const canonical = { ...canonicalChallengeTrack(legacy), id: asTrackId('canonical') }
  const alias = await createInboxRetirement(legacy, canonical)
  const f = fixture(canonical, 'both')
  f.values.set(INBOX_RETIREMENTS_KEY, JSON.stringify({ [id]: alias }))
  const [legacyGhostKey] = Object.keys(alias.ghostKeys)
  if (!legacyGhostKey) throw new Error('Expected a retired ghost key')
  await f.put(JSON.stringify(Object.values(f.ghosts.cloudRuns())[0]), 'ghost', legacyGhostKey)
  delete (f.ghosts as Partial<{ cloudRun: (key: string) => GhostRun | null }>).cloudRun
  await expect(f.reopen().sync(true)).resolves.toContain('Cloud sync:')
  expect(f.ghosts.mergeCloudRun).toHaveBeenCalledWith(alias.ghostKeys[legacyGhostKey], expect.any(Object))
})

it('reports real storage mutations separately from successful unchanged merges', async () => {
  const f = fixture(undefined, 'score')
  await f.put('[]', 'score', 'first')
  await f.put('[]', 'score', 'second')
  f.scores.mergeCloudScores.mockImplementationOnce(() => { f.touchScore(); return true })
  const sync = f.reopen()
  await expect(sync.sync(true, true)).resolves.toContain('1 restored')
  expect(sync.diagnostics('player')).toMatchObject({ status: 'completed',
    kinds: { score: { listed: 2, metadataPages: 1, payloadDownloads: 2, restored: 1, unchangedMerges: 1,
      downloadReasons: { explicitRecovery: 2 } } } })
})
