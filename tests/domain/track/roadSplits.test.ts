import { describe, expect, it } from 'vitest'
import { parseSharedTrackImport, parseTrackImport } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { packTrack, TrackReceiver } from '@/application/multiplayer/trackTransfer'
import { asTrackId, type RoadSplit, type Track } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { resolveSplitAnchor, roadSplitValidationMessage, splitAnchorAtSample } from '@/domain/track/roadSplits'
import { decodeTrack, TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

const track: Track = {
  id: asTrackId('split-stage'),
  name: 'Split stage',
  version: 8,
  points: [
    { id: 'straight', x: 0, y: 0, surface: 'street' },
    { id: 'finish', x: 1_200, y: 0, surface: 'street' },
  ],
  splits: [{
    id: 'bypass',
    entry: { sectionId: 'straight', fraction: 0.2 },
    exit: { sectionId: 'straight', fraction: 0.7 },
    interior: [
      { x: 440, y: -100, surface: 'dirt' },
      { x: 620, y: -100, surface: 'dirt' },
    ],
  }],
  trees: [],
  terrain: EMPTY_TERRAIN,
  routeKind: 'point-to-point',
  recoveryCheckpoints: [0.8],
  lighting: 'day',
  createdAt: 1,
  updatedAt: 1,
}

function exportTrack(track: Track, formatVersion = trackExportFormatVersion(track)): string {
  return JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion, track })
}

describe('paired road splits', () => {
  it('compiles an alternate arm at the original road samples without modifying the original', () => {
    const { path } = buildTrackGeometry(track)
    expect(path.points).toEqual(buildTrackGeometry({ ...track, splits: [] }).path.points)
    const arm = path.splits?.[0]
    expect(arm?.entryIndex).toBe(40)
    expect(arm?.exitIndex).toBe(140)
    expect(arm?.path.points[0]).toMatchObject({ x: 240, y: 0 })
    expect(arm?.path.points.at(-1)).toMatchObject({ x: 840, y: 0 })
    expect(arm?.path.points.some(point => point.surface === 'dirt')).toBe(true)
    expect(roadSplitValidationMessage(track, path)).toBeUndefined()
    const anchor = splitAnchorAtSample(path, 140)
    expect(anchor && resolveSplitAnchor(path, anchor)).toBe(140)
  })

  it('preserves the pair in unsigned and signed files and invalidates changed identities and caches', async () => {
    const original = parseTrackImport(exportTrack(track))
    expect(original.ok && original.track.splits?.[0]?.entry).toEqual(track.splits?.[0]?.entry)
    expect(parseTrackImport(exportTrack(track, 1)).ok).toBe(false)
    const keys = await createTrackSigningKey()
    const signed = await serializeSignedTrack(track, async () => keys)
    expect((await parseSharedTrackImport(signed)).ok).toBe(true)
    expect((await parseSharedTrackImport(signed.replace('-100', '-101'))).ok).toBe(false)

    const changed = { ...track, splits: track.splits?.map(split => ({
      ...split, interior: split.interior.map(point => ({ ...point, y: point.y - 10 })),
    })) ?? [] }
    const geometry = new TrackGeometryService()
    expect(courseIdentity(changed)).not.toBe(courseIdentity(track))
    expect(geometry.get(changed)).not.toBe(geometry.get(track))
  })

  it('rejects a bypass around an authored checkpoint', () => {
    const invalid = { ...track, recoveryCheckpoints: [0.4, 0.8] }
    expect(roadSplitValidationMessage(invalid, buildTrackGeometry(track).path)).toMatch(/checkpoint/i)
    expect(parseTrackImport(exportTrack(invalid)).ok).toBe(false)
  })

  it('transfers the same paired route through Nearby race staging', async () => {
    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const chunk of await packTrack(track)) received = await receiver.receive(new Uint8Array(chunk))
    expect(received?.splits?.[0]?.id).toBe('bypass')
    expect(received && courseIdentity(received)).toBe(courseIdentity(track))
  })

  it('keeps an authored curved return aligned after decoding and reversing a circuit', () => {
    const circuit: Track = {
      ...track, routeKind: 'circuit', splits: [], recoveryCheckpoints: [0.6],
      points: [
        { id: 'start', x: 0, y: 0, surface: 'street' },
        { id: 'bend', x: 600, y: 100, surface: 'street' },
        { id: 'filtered', x: 610, y: 100, surface: 'street' },
        { id: 'east', x: 1000, y: 0, surface: 'street' },
        { id: 'north', x: 1000, y: 650, surface: 'street' },
        { id: 'west', x: 0, y: 650, surface: 'street' },
        { id: 'close', x: 0, y: 0, surface: 'street' },
      ],
    }
    const main = buildTrackGeometry(circuit).path
    expect(resolveSplitAnchor(main, { sectionId: 'filtered', fraction: 0.2 })).toBe(-1)
    const entry = { sectionId: 'start', fraction: 0.4 }
    const exit = { sectionId: 'bend', fraction: 0.55 }
    const withSplit: Track = { ...circuit, splits: [{
      id: 'bend-bypass', entry, exit,
      interior: [{ x: 460, y: -115, surface: 'street' }, { x: 650, y: -100, surface: 'street' }],
    }] }
    const imported = parseTrackImport(exportTrack(withSplit))
    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    const reverse = buildTrackGeometry({ ...imported.track, start: { reversed: true, ratio: 0 } }).path
    const forward = buildTrackGeometry(withSplit).path
    expect(reverse.splits?.[0]?.exitIndex).toBe(resolveSplitAnchor(main, exit))
    expect(reverse.splits?.[0]?.path.points).toEqual(forward.splits?.[0]?.path.points)
  })

  it('rejects a branch that crosses its original road', () => {
    const invalid = { ...track, splits: track.splits?.map(split => ({
      ...split, interior: [
        { x: 440, y: -100, surface: 'street' as const },
        { x: 620, y: 100, surface: 'street' as const },
      ],
    })) ?? [] }
    const result = parseTrackImport(exportTrack(invalid))
    expect(!result.ok && result.message).toMatch(/crosses/)
  })

  it('requires enough room to steer onto the alternate arm', () => {
    const narrow = { ...track, splits: track.splits?.map(split => ({
      ...split, interior: split.interior.map(point => ({ ...point, y: -55 })),
    })) ?? [] }
    const result = parseTrackImport(exportTrack(narrow))
    expect(!result.ok && result.message).toMatch(/farther/)
  })

  it('compiles independent pairs in authored road order and rejects overlapping intervals', () => {
    const first: RoadSplit = {
      id: 'first', entry: { sectionId: 'straight', fraction: 0.1 }, exit: { sectionId: 'straight', fraction: 0.35 },
      interior: [{ x: 260, y: -105, surface: 'street' }],
    }
    const second: RoadSplit = {
      id: 'second', entry: { sectionId: 'straight', fraction: 0.45 }, exit: { sectionId: 'straight', fraction: 0.73 },
      interior: [{ x: 665, y: 110, surface: 'street' }],
    }
    const circuit = { ...track, splits: [second, first] }
    expect(buildTrackGeometry(circuit).path.splits?.map(split => split.id)).toEqual(['first', 'second'])
    expect(courseIdentity(circuit)).toBe(courseIdentity({ ...circuit, splits: [first, second] }))
    const overlapping = { ...track, splits: [first, { ...second, entry: { ...second.entry, fraction: 0.3 } }] }
    const result = parseTrackImport(exportTrack(overlapping))
    expect(!result.ok && result.message).toMatch(/overlap/)
  })

  it('preserves both routes in storage and rejects conflicting or unsupported layouts', () => {
    const encoded = encodeStoredCourse(track)
    expect(encoded).not.toHaveProperty('points')
    expect(decodeTrack(encoded, 1)).toEqual(decodeTrack(track, 1))
    expect(decodeTrack({ ...encoded, points: track.points }, 1)).toBeUndefined()
    expect(decodeTrack({ ...encoded, roadLayout: { version: 2 } }, 1)).toBeUndefined()
    const ordinary = { ...track, splits: [] }
    expect(encodeStoredCourse(ordinary)).toBe(ordinary)
  })
})
