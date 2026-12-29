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
import { CITY_ZONE_KINDS, KIDS_ZONE_KINDS, LEGACY_ZONE_CELLS, MAX_ZONE_CELLS, type ZoneCell } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { MAX_PAINT_CHUNKS, PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { decodeRaceTrack, decodeTrack } from '@/domain/track/trackCodec'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { requireFixture } from '../fixtures/requireFixture'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'
import { splitStage } from '../fixtures/splitStage'

const cityTrack: Track = { ...requireFixture(decodeTrack(splitStage(), 1)), environmentId: 'cityscape' }
const kidsTrack: Track = { ...cityTrack, environmentId: 'kids-room' }
const meadow: ZoneCell = { x: 0, y: 0, seed: 0, density: 50, kind: 'forest' }
const cityZones: readonly ZoneCell[] = CITY_ZONE_KINDS.map((kind, x) => ({ x, y: 0, kind, seed: x, density: 50 }))
const kidsZones: readonly ZoneCell[] = KIDS_ZONE_KINDS.map((kind, x) => ({ x, y: -1, kind, seed: x, density: 62 }))
const paintData = 'BPRZafhv'.padEnd(PAINT_SAMPLES, 'A')
const meadowPaint = [{ x: 0, y: 0, data: paintData }]
const cityPaint = [{ x: -1, y: 0, data: paintData }]
const kidsPaint = [{ x: 0, y: -1, data: paintData }]
const cityscapeAppearance = { texturePaint: cityPaint, sceneryZones: cityZones }
const kidsRoomAppearance = { texturePaint: kidsPaint, sceneryZones: kidsZones }
const appearance = { texturePaint: meadowPaint, sceneryZones: [meadow], cityscapeAppearance, kidsRoomAppearance }
const decorated: Track = { ...kidsTrack, ...appearance }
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

describe('environment appearance persistence', () => {
  it('keeps all three layers through local save, split storage, file export and Nearby transfer', async () => {
    const expandedRoom = { ...kidsRoomAppearance, sceneryZones: zoneLayer('kids-laundry', LEGACY_ZONE_CELLS + 1) }
    const expected = { ...appearance, environmentId: 'kids-room', kidsRoomAppearance: expandedRoom }
    const track = { ...decorated, kidsRoomAppearance: expandedRoom }
    const open = repository()
    expect(open().save(track)).toBe(true)
    expect(open().find(track.id)).toMatchObject(expected)
    const stored = encodeStoredCourse(track)
    expect(stored).toMatchObject({ roadLayout: { version: 1 }, kidsRoomAppearance: { sceneryZones: { version: 1 } } })
    expect(decodeTrack(stored, 1)).toMatchObject(expected)
    expect(importedTrack(parseTrackImport(serializeTrack(track).content))).toMatchObject(expected)
    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(track)) received = await receiver.receive(Uint8Array.from(packet))
    expect(received).toMatchObject(expected)
  })

  it('restores signed appearance for challenges and excludes all three layers from race identity and replay decoding', async () => {
    expect(courseIdentity(decorated)).toBe(courseIdentity(kidsTrack))
    expect(challengeCourseLayout(decorated)).toBe(challengeCourseLayout(kidsTrack))
    expect(decodeRaceTrack(decorated, 1)).toEqual(kidsTrack)
    const signed = await serializeSignedTrack(decorated, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(signed, ghost, createTrackSigningKey)
    const shared = await parseSharedTrackImport(reply)
    expect(shared).toMatchObject({ signedSource: signed, signedChallengeSource: reply })
    const imported = importedTrack(shared)
    expect(imported).toMatchObject({ ...appearance, environmentId: 'kids-room' })
    const origin = { owner: 'recipient', id: `1234567890123:${'0'.repeat(64)}` }
    const local = { ...kidsTrack, kidsRoomAppearance: { texturePaint: meadowPaint } }
    const selected = selectReceivedChallenge(local, { ...imported, signedSource: signed }, origin)
    expect(selected).toMatchObject({ ...appearance, id: local.id, creatorChallenge: ghost })
    expect(local.kidsRoomAppearance).toEqual({ texturePaint: meadowPaint })
    const { cityscapeAppearance: _city, kidsRoomAppearance: _room, ...legacy } = imported
    const projected = selectReceivedChallenge(decorated, { ...legacy, signedSource: signed }, origin)
    const replay = importedTrack(await parseReplayTrackImport(reply))
    for (const key of ['cityscapeAppearance', 'kidsRoomAppearance']) {
      expect(projected).not.toHaveProperty(key)
      expect(replay).not.toHaveProperty(key)
    }
    expect(replay).not.toHaveProperty('sceneryZones')
    expect(replay).not.toHaveProperty('texturePaint')
  })

  it('rejects wrong-palette and over-budget inputs independently of the hidden layer and road', () => {
    expect(decodeTrack({
      ...decorated,
      sceneryZones: [cityZones[0], meadow],
      cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: [meadow, ...cityZones] },
      kidsRoomAppearance: { texturePaint: kidsPaint, sceneryZones: [cityZones[0], meadow, ...kidsZones] },
    }, 1)).toEqual(decorated)
    const fullZones = Array.from({ length: MAX_ZONE_CELLS + 1 }, (_, x) => ({ ...cityZones[0], x }))
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: fullZones } }, 1)?.cityscapeAppearance).toEqual({ texturePaint: cityPaint })
    const fullPaint = Array.from({ length: MAX_PAINT_CHUNKS + 1 }, (_, x) => ({ x, y: 0, data: paintData }))
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { texturePaint: fullPaint, sceneryZones: cityZones } }, 1)?.cityscapeAppearance).toEqual({ sceneryZones: cityZones })
    expect(decodeTrack({ ...decorated, cityscapeAppearance: { sceneryZones: [meadow] } }, 1)).not.toHaveProperty('cityscapeAppearance')
  })

  it('undoes and saves Cityscape edits while retaining hidden Meadow and Kids’ Room artwork', () => {
    const original: Track = { ...cityTrack, sceneryZones: [meadow], texturePaint: meadowPaint, kidsRoomAppearance, raceRevision: 42, creatorChallenge: ghost }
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
    apply({ type: 'set-scenery-zones', zones: cityZones })
    expect(activeSceneryZones(track)).toEqual(cityZones)
    expect(session.isDirty(track, original)).toBe(true)
    expect(session.isDirty(apply({ type: 'undo' }), original)).toBe(false)
    apply({ type: 'redo' })
    apply({ type: 'set-texture-paint', paint: cityPaint })
    expect(activeTexturePaint(track)).toEqual(cityPaint)
    expect(track.raceRevision).toBe(42)
    expect(track.creatorChallenge).toBe(ghost)
    expect(session.save(track)).toBe(true)
    expect(open().find(track.id)).toMatchObject(appearance)
    expect(session.isDirty(track, open().find(track.id))).toBe(false)
    apply({ type: 'set-scenery-zones', zones: [] })
    expect(apply({ type: 'set-texture-paint', paint: [] })).not.toHaveProperty('cityscapeAppearance')
    expect(track.texturePaint).toBe(meadowPaint)
    expect(track.sceneryZones).toEqual([meadow])
    expect(track.kidsRoomAppearance).toEqual(kidsRoomAppearance)
  })

  it('switches among all four themes and saves Kids’ Room edits with both hidden layers intact', () => {
    const open = repository()
    const session = new EditorSession(open(), () => 100)
    const original = { ...decorated, recoveryCheckpoints: [], raceRevision: 42, creatorChallenge: ghost }
    let editor = createEditorState(original.points, original.trees, original.start, original.terrain, original)
    let track: Track = original
    const apply = (command: EditorCommand) => {
      const result = session.apply(editor, track, command)
      if ('rejection' in result) throw new Error(result.rejection)
      editor = result.editor
      track = result.track ?? track
    }
    const themes = [
      { environmentId: 'grass', paint: meadowPaint, zones: [meadow] },
      { environmentId: 'desert', paint: [], zones: [] },
      { environmentId: 'cityscape', paint: cityPaint, zones: cityZones },
      { environmentId: 'kids-room', paint: kidsPaint, zones: kidsZones },
    ] as const
    for (const { environmentId, paint, zones } of themes) {
      apply({ type: 'set-environment', environmentId })
      expect(activeTexturePaint(track)).toEqual(paint)
      expect(activeSceneryZones(track)).toEqual(zones)
      expect(track).toMatchObject(appearance)
    }
    expect(session.isDirty(track, original)).toBe(false)
    apply({ type: 'set-texture-paint', paint: [] })
    expect(activeTexturePaint(track)).toEqual([])
    expect(session.isDirty(track, original)).toBe(true)
    apply({ type: 'undo' })
    expect(session.isDirty(track, original)).toBe(false)
    apply({ type: 'redo' })
    expect(track.raceRevision).toBe(42)
    expect(track.creatorChallenge).toBe(ghost)
    expect(session.save(track)).toBe(true)
    expect(open().find(track.id)).toMatchObject({ ...appearance, kidsRoomAppearance: { sceneryZones: kidsZones } })
    expect(open().find(track.id)?.kidsRoomAppearance).not.toHaveProperty('texturePaint')
  })
})
