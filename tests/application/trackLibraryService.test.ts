import { savedDrift } from '../fixtures/driftEditor'
import { describe, expect, it, vi } from 'vitest'
import type {
  ScoreStore,
  TrackStore,
} from '@/application/ports/storage'
import { TrackLibraryService } from '@/application/library/trackLibraryService'
import { asTrackId, type Track, type TrackId } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { createStarterTrack } from '@/domain/track/starterTrack'

class TrackMemory implements TrackStore {
  readonly tracks = new Map<TrackId, Track>()

  list = (): readonly Track[] => [...this.tracks.values()]
  find = (id: TrackId): Track | undefined => this.tracks.get(id)
  save = (track: Track): boolean => {
    this.tracks.set(track.id, track)
    return true
  }
  remove = (id: TrackId): boolean => this.tracks.delete(id)
}

function setup(initial: readonly Track[] = []) {
  const trackStore = new TrackMemory()
  for (const track of initial) trackStore.save(track)
  const scoreStore: ScoreStore = {
    forTrack: () => [],
    record: vi.fn(() => true),
    removeTrack: vi.fn(() => true),
  }
  const service = new TrackLibraryService({
    trackStore,
    scoreStore,
    createId: () => asTrackId('created'),
    now: () => 500,
  })
  return { service, trackStore, scoreStore }
}

describe('TrackLibraryService', () => {
  it('keeps legacy courses local through metadata edits and creates independent editable Drift copies', async () => {
    const original = savedDrift()
    const { trackStore, scoreStore } = setup([original])
    const save = vi.spyOn(trackStore, 'save')
    const driftProofs = { load: vi.fn(), save: vi.fn(), remove: vi.fn() }
    const service = new TrackLibraryService({ trackStore: { ...trackStore, isLegacyDrift: id => id === original.id }, scoreStore,
      createId: () => asTrackId('copy'), now: () => 44, driftOwner: () => 'owner', driftProofs })
    expect(await service.setTags(original.id, ['technical'])).toMatchObject({ ok: false })
    expect(await service.rename(original.id, 'Legacy')).toMatchObject({ ok: false })
    expect(save).not.toHaveBeenCalled()
    const copied = await service.saveAs({ ...original, origin: 'imported' }, 'My course')
    expect(copied).toMatchObject({ ok: true, track: { id: 'copy', origin: 'local', drift: original.drift } })
    expect(trackStore.find(original.id)).toBe(original)
    expect(await service.delete(asTrackId('copy'))).toBe(true)
    expect(driftProofs.remove).toHaveBeenCalledWith('owner', 'copy')
    expect(scoreStore.removeTrack).not.toHaveBeenCalled()
  })

  it('normalizes a unique name and creates an empty persisted track', () => {
    const { service, trackStore } = setup()

    expect(service.create('  Midnight   Harbor  ')).toEqual({
      ok: true,
      track: {
        id: 'created',
        name: 'Midnight Harbor',
        version: 8,
        points: [],
        autoCheckpoints: true,
        trees: [],
        terrain: { cellSize: 32, cells: [] },
        start: { ratio: 0, reversed: false },
        lighting: 'day',
        environmentId: 'grass',
        scenery: [],
        raceRevision: 500,
        createdAt: 500,
        updatedAt: 500,
      },
    })
    expect(trackStore.find(asTrackId('created'))?.name).toBe(
      'Midnight Harbor',
    )
  })

  it('rejects empty and case-insensitively duplicated names', () => {
    const existing = createStarterTrack(asTrackId('starter'), 1)
    const { service } = setup([existing])

    expect(service.create('   ')).toEqual({
      ok: false,
      message: 'Enter a track name.',
    })
    expect(service.create('starter circuit')).toEqual({
      ok: false,
      message: 'That track name is already in use.',
    })
    expect(service.rename(existing.id, '  Starter   Circuit ')).toEqual({
      ok: true,
      track: existing,
    })
  })

  it('renames with a stable id and removes scores when deleting', () => {
    const first = createStarterTrack(asTrackId('first'), 1)
    const second = createStarterTrack(asTrackId('second'), 2)
    const { service, trackStore, scoreStore } = setup([first, second])

    expect(service.rename(first.id, 'Coastal Run')).toMatchObject({
      ok: true,
      track: {
        id: 'first',
        name: 'Coastal Run',
        createdAt: 1,
        updatedAt: 500,
      },
    })
    expect(service.delete(second.id)).toBe(true)
    expect(trackStore.find(second.id)).toBeUndefined()
    expect(scoreStore.removeTrack).toHaveBeenCalledWith(second.id)
  })
  it('saves up to three tags without invalidating race records and rejects read-only imports', () => {
    const legacy = createStarterTrack(asTrackId('taggable'), 20)
    const imported = { ...createStarterTrack(asTrackId('imported-tags'), 25), origin: 'imported' as const }
    const { service, trackStore } = setup([legacy, imported])

    expect(service.setTags(legacy.id, ['technical', 'bridges', 'jumps'])).toMatchObject({
      ok: true,
      track: { tags: ['technical', 'bridges', 'jumps'], raceRevision: legacy.raceRevision ?? legacy.updatedAt, updatedAt: 500 },
    })
    expect(service.setTags(legacy.id, ['drifting'])).toEqual({
      ok: false, message: 'Choose up to 3 supported tags.',
    })
    expect(trackStore.find(legacy.id)?.tags).toEqual(['technical', 'bridges', 'jumps'])
    expect(service.setTags(legacy.id, ['technical', 'bridges', 'jumps', 'off-road'])).toEqual({
      ok: false, message: 'Choose up to 3 supported tags.',
    })
    expect(service.setTags(imported.id, ['technical'])).toEqual({
      ok: false, message: 'This track’s tags are read-only.',
    })
    expect(trackStore.find(imported.id)?.tags).toBeUndefined()
  })
  it('stores only trusted marketplace codes and drops them from ordinary imports and forks', async () => {
    const source = { ...createStarterTrack(asTrackId('public-source'), 30), shortCode: 'A1B2C' }
    const plain = await setup().service.importShared(source)
    const marketplace = await setup().service.importShared(source, 'D3E4F')
    const fork = await setup([source]).service.saveAs(source, 'Local Copy')

    expect(plain.ok && plain.track).not.toHaveProperty('shortCode')
    expect(marketplace).toMatchObject({ ok: true, track: { shortCode: 'D3E4F' } })
    expect(fork.ok && fork.track).not.toHaveProperty('shortCode')
  })
  it('attributes old local tracks, but preserves imported credits across renames and share copies', async () => {
    const legacy = createStarterTrack(asTrackId('legacy-local'), 42)
    const imported = { ...createStarterTrack(asTrackId('imported'), 30), origin: 'imported' as const }
    const other = {
      ...createStarterTrack(asTrackId('other'), 20),
      creator: { id: 'different-user-id', name: 'Another Racer' },
      origin: 'imported' as const,
    }
    const { service, trackStore } = setup([{ ...legacy, creator: { id: 'local-user-123', name: 'Old Name' } }, imported, other])
    const creator = { id: 'local-user-123', name: 'First Name' }
    expect(service.recredit(creator)).toEqual({ ok: true, count: 1 })
    const first = trackStore.find(legacy.id)
    expect(first?.creator).toEqual(creator)
    expect(first?.updatedAt).toBe(42)
    expect(first?.raceRevision).toBe(legacy.raceRevision)
    expect(trackStore.find(imported.id)?.creator).toBeUndefined()
    expect(trackStore.find(other.id)?.creator?.name).toBe('Another Racer')
    expect(service.recredit({ ...creator, name: 'New Name' })).toEqual({ ok: true, count: 1 })
    expect(trackStore.find(legacy.id)?.creator?.name).toBe('New Name')
    expect(service.recredit({ ...creator, name: 'New Name' })).toEqual({ ok: true, count: 0 })
    const shared = await service.importShared(other)
    expect(shared.ok).toBe(true)
    if (shared.ok) {
      expect(shared.track.creator).toEqual(other.creator)
      expect(shared.track.origin).toBe('imported')
    }
  })

  it('credits new tracks immediately when a profile exists', async () => {
    const { service } = setup()
    const creator = { id: 'local-user-123', name: 'Julien QC' }
    const result = await service.create('Morning Rally', creator)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.track.creator).toEqual(creator)
  })

  it('forks shared courses without carrying signed provenance or creator replay metadata', async () => {
    const shared = { ...createStarterTrack(asTrackId('signed-original'), 30), origin: 'imported' as const,
      signedSource: 'canonical-signed-source', signedChallengeSource: 'single-reply-wrapper',
      creatorChallenge: { car: 'red' as const, laps: 1 as const, time: 2, frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 2, x: 2, y: 1, angle: 0, z: 0, structureRunId: null },
      ] },
    }
    const { service } = setup([shared])
    const fork = await service.saveAs(shared, 'My Copy')
    expect(fork.ok).toBe(true)
    if (!fork.ok) return
    expect(fork.track).toMatchObject({ origin: 'local', name: 'My Copy' })
    expect(fork.track).not.toHaveProperty('signedSource')
    expect(fork.track).not.toHaveProperty('signedChallengeSource')
    expect(fork.track).not.toHaveProperty('creatorChallenge')
    expect(service.select(shared.id)).toMatchObject({ creatorChallenge: { time: 2 }, signedSource: 'canonical-signed-source' })
  })
})

it('keeps the original inbox message after rehydrating and only reuses the same challenge and account', async () => {
  const origin = { id: `1796688000000:${'a'.repeat(64)}`, owner: 'account-a' }
  const source = { ...createStarterTrack(asTrackId('received'), 1), origin: 'imported' as const,
    signedSource: 'signed course', inboxChallengeOrigin: origin,
    creatorChallenge: { car: 'blue' as const, laps: 1 as const, time: 5, frames: [
      { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 5, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
    ] } }
  const { service } = setup()
  const saved = await service.importShared(source)
  if (!saved.ok) throw new Error(saved.message)
  const loaded = decodeTrack(JSON.parse(JSON.stringify(saved.track)), 600)
  expect(loaded?.inboxChallengeOrigin).toEqual(origin)
  if (!loaded) throw new Error('Stored track not restored')
  const reopened = setup([loaded]).service
  expect(reopened.findMarketplaceCopy(source)).toEqual(loaded)
  expect(reopened.findMarketplaceCopy({ ...source, inboxChallengeOrigin: { ...origin, owner: 'account-b' } })).toBeUndefined()
  expect(reopened.findMarketplaceCopy({ ...source, inboxChallengeOrigin: { ...origin, id: `1796688000000:${'b'.repeat(64)}` } })).toBeUndefined()
  expect(decodeTrack({ ...loaded, inboxChallengeOrigin: { id: 'bad', owner: 'account-a' } }, 600)?.inboxChallengeOrigin).toBeUndefined()
})
