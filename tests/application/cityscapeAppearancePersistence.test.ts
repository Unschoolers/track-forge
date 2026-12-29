import { describe, expect, it } from 'vitest'
import { EditorSession } from '@/application/editor/editorSession'
import { selectReceivedChallenge } from '@/application/library/canonicalChallengeTrack'
import { challengeCourseLayout } from '@/application/library/challengeCourseIdentity'
import { parseReplayTrackImport, parseSharedTrackImport, parseTrackImport, type TrackImportResult } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { packTrack, TrackReceiver } from '@/application/multiplayer/trackTransfer'
import type { KeyValueStore } from '@/application/ports/storage'
import { createEditorState, type EditorCommand } from '@/domain/editor/editorState'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { CITY_ZONE_KINDS, DESERT_ZONE_KINDS, MAX_ZONE_CELLS, type ZoneCell } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { MAX_PAINT_CHUNKS, PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { decodeRaceTrack, decodeTrack } from '@/domain/track/trackCodec'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

const cityTrack: Track = { ...requireFixture(decodeTrack(splitStage(), 1)), environmentId: 'cityscape' }
const meadow: ZoneCell = { x: 0, y: 0, seed: 0, density: 50, kind: 'forest' }
const cityZones: readonly ZoneCell[] = CITY_ZONE_KINDS.map((kind, x) => ({ x, y: 0, kind, seed: x, density: 50 }))
const desertZones: readonly ZoneCell[] = DESERT_ZONE_KINDS.map((kind, x) => ({ x, y: -1, kind, seed: x, density: 65 }))
const paintData = 'BPRZafhv'.padEnd(PAINT_SAMPLES, 'A')
const meadowPaint = [{ x: 0, y: 0, data: paintData }]
const cityPaint = [{ x: -1, y: 0, data: paintData }]
const desertPaint = [{ x: 0, y: -1, data: paintData }]
const cityscapeAppearance = { texturePaint: cityPaint, sceneryZones: cityZones }
const desertAppearance = { texturePaint: desertPaint, sceneryZones: desertZones }
const decorated: Track = { ...cityTrack, texturePaint: meadowPaint, sceneryZones: [meadow], cityscapeAppearance, desertAppearance }
const ghost: CreatorGhostChallenge = { car: 'red', laps: 1, time: 1, frames: [
  { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
  { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
] }

function importedTrack(result: TrackImportResult): Track {
  if (!result.ok) throw new Error(result.message)
  return result.track
}

function repository() {
  const values = new Map<string, string>()
  const store: KeyValueStore = {
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); return true },
    remove: key => values.delete(key),
  }
  return () => new BrowserTrackRepository(store)
}

function expectAppearanceLayers(track: Track | undefined) {
  expect(track?.cityscapeAppearance).toEqual(cityscapeAppearance)
  expect(track?.desertAppearance).toEqual(desertAppearance)
  expect(track?.sceneryZones).toEqual([meadow])
  expect(track?.texturePaint).toEqual(meadowPaint)
}

describe('environment appearance persistence', () => {
  it('stores isolated copies of all palettes on local save', () => {
    const open = repository()
    expect(open().save(decorated)).toBe(true)
    const reloaded = open()
    const first = requireFixture(reloaded.find(decorated.id))
    expectAppearanceLayers(first)
    const second = requireFixture(reloaded.find(decorated.id))
    expect(second.desertAppearance?.texturePaint?.[0]).not.toBe(first.desertAppearance?.texturePaint?.[0])
    expect(second.desertAppearance?.sceneryZones?.[0]).not.toBe(first.desertAppearance?.sceneryZones?.[0])
  })

  it('round trips all three layers through packed storage, export and Nearby', async () => {
    expectAppearanceLayers(decodeTrack(encodeStoredCourse(decorated), 1))
    expectAppearanceLayers(importedTrack(parseTrackImport(serializeTrack(decorated).content)))
    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(decorated)) received = await receiver.receive(Uint8Array.from(packet))
    expectAppearanceLayers(received ?? undefined)
  })

  it('uses signed appearance and excludes cosmetic layers from race identity and replay decoding', async () => {
    expect(courseIdentity(decorated)).toBe(courseIdentity(cityTrack))
    expect(challengeCourseLayout(decorated)).toBe(challengeCourseLayout(cityTrack))
    expect(decodeRaceTrack(decorated, 1)).toEqual(cityTrack)
    const signed = await serializeSignedTrack(decorated, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(signed, ghost, createTrackSigningKey)
    const imported = importedTrack(await parseSharedTrackImport(reply))
    expectAppearanceLayers(imported)
    const origin = { owner: 'recipient', id: `1234567890123:${'0'.repeat(64)}` }
    const selected = selectReceivedChallenge(cityTrack, { ...imported, signedSource: signed }, origin)
    expectAppearanceLayers(selected)
    expect(selected.id).toBe(cityTrack.id)
    const { cityscapeAppearance: _city, desertAppearance: _desert, ...legacy } = imported
    const legacySelection = selectReceivedChallenge(decorated, { ...legacy, signedSource: signed }, origin)
    const replay = importedTrack(await parseReplayTrackImport(reply))
    for (const track of [legacySelection, replay]) {
      expect(track).not.toHaveProperty('cityscapeAppearance')
      expect(track).not.toHaveProperty('desertAppearance')
    }
  })

  it('rejects wrong-palette and over-budget inputs independently of the hidden layer and road', () => {
    expect(decodeTrack({ ...decorated, sceneryZones: [cityZones[0], meadow], cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: [meadow, ...cityZones] } }, 1)).toEqual(decorated)
    const fullZones = Array.from({ length: MAX_ZONE_CELLS + 1 }, (_, x) => ({ ...cityZones[0], x }))
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: fullZones } }, 1)?.cityscapeAppearance).toEqual({ texturePaint: cityPaint })
    const fullPaint = Array.from({ length: MAX_PAINT_CHUNKS + 1 }, (_, x) => ({ x, y: 0, data: paintData }))
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { texturePaint: fullPaint, sceneryZones: cityZones } }, 1)?.cityscapeAppearance).toEqual({ sceneryZones: cityZones })
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { sceneryZones: [meadow] } }, 1)).not.toHaveProperty('cityscapeAppearance')
  })

  it('validates the Desert palette even when Cityscape is active', () => {
    const wrongPalette = [...cityZones.filter(zone => zone.kind !== 'spectators'), meadow]
    const layered = { ...decorated, desertAppearance: { ...desertAppearance, sceneryZones: [...wrongPalette, ...desertZones] } }
    expect(decodeTrack(layered, 1)).toEqual(decorated)
    expect(decodeTrack({ ...layered, desertAppearance: { sceneryZones: wrongPalette } }, 1)).not.toHaveProperty('desertAppearance')
  })

  it.each([
    { environmentId: 'cityscape', key: 'cityscapeAppearance', zones: cityZones, paint: cityPaint, hidden: { desertAppearance } },
    { environmentId: 'desert', key: 'desertAppearance', zones: desertZones, paint: desertPaint, hidden: { cityscapeAppearance } },
  ] as const)('marks $environmentId appearance dirty and preserves the creator replay and hidden artwork', ({ environmentId, key, zones, paint, hidden }) => {
    const original: Track = { ...cityTrack, ...hidden, environmentId, sceneryZones: [meadow], texturePaint: meadowPaint, raceRevision: 42, creatorChallenge: ghost }
    const open = repository()
    const session = new EditorSession(open(), () => 100)
    let editor = createEditorState(original.points, original.trees, original.start, original.terrain, original)
    let track: Track = original
    const apply = (command: EditorCommand) => {
      const result = session.apply(editor, track, command)
      if ('rejection' in result) throw new Error(result.rejection)
      editor = result.editor
      track = result.track ?? track
      return track
    }
    apply({ type: 'set-scenery-zones', zones })
    expect(activeSceneryZones(track)).toEqual(zones)
    expect(session.isDirty(track, original)).toBe(true)
    expect(session.isDirty(apply({ type: 'undo' }), original)).toBe(false)
    apply({ type: 'redo' })
    apply({ type: 'set-texture-paint', paint })
    expect(activeTexturePaint(track)).toEqual(paint)
    expect(track.raceRevision).toBe(42)
    expect(track.creatorChallenge).toBe(ghost)
    expect(session.save(track)).toBe(true)
    expectAppearanceLayers(open().find(track.id))
    expect(session.isDirty(track, open().find(track.id))).toBe(false)
    apply({ type: 'set-scenery-zones', zones: [] })
    expect(apply({ type: 'set-texture-paint', paint: [] })).not.toHaveProperty(key)
    expect(track).toMatchObject(hidden)
    expect(track.texturePaint).toBe(meadowPaint)
    expect(track.sceneryZones).toEqual([meadow])
  })
})
