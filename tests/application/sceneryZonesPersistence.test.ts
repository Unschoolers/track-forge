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
import { MAX_PAINT_CHUNKS, PAINT_SAMPLES, type TexturePaint } from '@/domain/track/texturePaint'
import { MAX_TRACK_EXPORT_CHARS, TRACK_EXPORT_FORMAT, decodeRaceTrack, decodeTrack, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { MAX_ZONE_CELLS, ZONE_CELL_SIZE, ZONE_KINDS, ZONE_WORLD_LIMIT, type ZoneCell } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'
import { prepareOwnedCupTrack, prepareCupCourse, validateTrack } from '../../apps/api/validation/track-validator'
import { describeBackup, digest } from '../../apps/api/src/tracks/trackBackup'

const circuit = requireFixture(decodeTrack(splitStage(), 1))
const zones = ZONE_KINDS.map((kind, x) => ({ x: x - 2, y: -1, kind, density: x + 1, seed: 255 - x }))
const painted = { ...circuit, sceneryZones: zones }
const ghost: CreatorGhostChallenge = {
  car: 'red', laps: 1, time: 1, frames: [
    { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
    { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
  ],
}

function importedTrack(result: TrackImportResult): Track {
  if (!result.ok) throw new Error(result.message)
  return result.track
}

function repository() {
  const entries = new Map<string, string>()
  const storage: KeyValueStore = {
    get: key => entries.get(key) ?? null,
    set: (key, value) => { entries.set(key, value); return true },
    remove: key => entries.delete(key),
  }
  return {
    open: () => new BrowserTrackRepository(storage),
    stored: (): unknown => JSON.parse(storage.get(STORAGE_KEYS.tracks) ?? '[]'),
  }
}

function fullTexturePaint(): TexturePaint {
  return Array.from({ length: MAX_PAINT_CHUNKS }, (_, x) => ({
    x, y: 0, data: 'B'.repeat(PAINT_SAMPLES),
  }))
}

describe('scenery zone persistence', () => {
  it('roundtrips full Meadow and Cityscape appearance layers under the existing track payload cap', () => {
    const paint = fullTexturePaint()
    const meadowZones = zoneLayer('forest', MAX_ZONE_CELLS)
    const cityZones = zoneLayer('city-park', MAX_ZONE_CELLS)
    const authored = {
      ...circuit,
      environmentId: 'grass' as const,
      texturePaint: paint,
      sceneryZones: meadowZones,
      cityscapeAppearance: { texturePaint: paint, sceneryZones: cityZones },
    }
    const content = serializeTrack(authored).content
    expect(JSON.stringify(authored).length).toBeGreaterThan(MAX_TRACK_EXPORT_CHARS)
    expect(content.length).toBeLessThanOrEqual(MAX_TRACK_EXPORT_CHARS)
    expect(JSON.parse(content)).toMatchObject({
      track: { sceneryZones: { version: 1 }, cityscapeAppearance: { sceneryZones: { version: 1 } } },
    })

    const restored = importedTrack(parseTrackImport(content))
    expect(restored.sceneryZones).toEqual(meadowZones)
    expect(restored.texturePaint).toEqual(paint)
    expect(restored.cityscapeAppearance?.sceneryZones).toEqual(cityZones)
    expect(restored.cityscapeAppearance?.texturePaint).toEqual(paint)
    expect(activeSceneryZones(restored)).toEqual(meadowZones)
    expect(activeTexturePaint(restored)).toEqual(paint)
    const cityscape = { ...restored, environmentId: 'cityscape' as const }
    expect(activeSceneryZones(cityscape)).toEqual(cityZones)
    expect(activeTexturePaint(cityscape)).toEqual(paint)
    expect(courseIdentity(restored)).toBe(courseIdentity(circuit))
    expect(decodeRaceTrack(authored, 1)).toEqual(circuit)
    expect(decodeRaceTrack(restored, 1)).not.toHaveProperty('cityscapeAppearance')
    expect(decodeRaceTrack(restored, 1)).not.toHaveProperty('sceneryZones')
  })

  it('keeps all five zone kinds through split storage, library reload, file import and Nearby sharing', async () => {
    const { open } = repository()
    expect(open().save(painted)).toBe(true)
    const reloaded = open().find(painted.id)
    expect(reloaded?.sceneryZones).toEqual(zones)
    expect(decodeTrack(encodeStoredCourse(painted), 1)?.sceneryZones).toEqual(zones)
    const content = serializeTrack(painted).content
    expect(content).toBe(JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(painted), track: painted }))
    expect(importedTrack(parseTrackImport(content)).sceneryZones).toEqual(zones)

    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(painted)) {
      received = await receiver.receive(Uint8Array.from(packet))
    }
    expect(received?.sceneryZones).toEqual(zones)
  })

  it('saves and transfers compact split courses with both appearance layers intact', async () => {
    const meadowZones = zoneLayer('forest')
    const cityZones = zoneLayer('city-downtown')
    const track: Track = { ...circuit, sceneryZones: meadowZones, cityscapeAppearance: { sceneryZones: cityZones } }
    const appearance = { sceneryZones: meadowZones, cityscapeAppearance: { sceneryZones: cityZones } }
    const compact = { sceneryZones: { version: 1 }, cityscapeAppearance: { sceneryZones: { version: 1 } } }
    const { open, stored } = repository()
    expect(open().save(track)).toBe(true)
    expect(stored()).toMatchObject([compact])
    expect(open().find(track.id)).toMatchObject(appearance)

    const storedCourse = encodeStoredCourse(track)
    expect(storedCourse).toMatchObject({ ...compact, roadLayout: { version: 1 } })
    expect(decodeTrack(storedCourse, 1)).toEqual(track)
    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(track)) {
      received = await receiver.receive(Uint8Array.from(packet))
    }
    expect(received).toMatchObject(appearance)
  })

  it('uses the signed original for received challenge appearance while preserving race identity', async () => {
    expect(courseIdentity(painted)).toBe(courseIdentity(circuit))
    expect(challengeCourseLayout(painted)).toBe(challengeCourseLayout(circuit))
    expect(decodeRaceTrack(painted, 1)).toEqual(circuit)
    const signed = await serializeSignedTrack(painted, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(signed, ghost, createTrackSigningKey)
    const received = await parseSharedTrackImport(reply)
    expect(received).toMatchObject({ signedSource: signed, signedChallengeSource: reply })
    const original = { ...importedTrack(received), signedSource: signed }
    const origin = { owner: 'recipient', id: `1234567890123:${'0'.repeat(64)}` }
    const selected = selectReceivedChallenge(circuit, original, origin)
    expect(selected.id).toBe(circuit.id)
    expect(selected.sceneryZones).toEqual(zones)
    const { sceneryZones: _discard, ...withoutZones } = original
    expect(selectReceivedChallenge(painted, withoutZones, origin)).not.toHaveProperty('sceneryZones')
    expect(importedTrack(await parseReplayTrackImport(reply))).not.toHaveProperty('sceneryZones')
  })

  it('signs compact appearance and forwards the exact signed original', async () => {
    const meadowZones = zoneLayer('dark-forest')
    const cityZones = zoneLayer('city-old-town')
    const track: Track = { ...circuit, sceneryZones: meadowZones, cityscapeAppearance: { sceneryZones: cityZones } }
    const signed = await serializeSignedTrack(track, createTrackSigningKey)
    expect(signed.length).toBeLessThanOrEqual(MAX_TRACK_EXPORT_CHARS)
    expect(JSON.parse(signed)).toMatchObject({
      track: { sceneryZones: { version: 1 }, cityscapeAppearance: { sceneryZones: { version: 1 } } },
    })
    const reply = await serializeSignedTrackReply(signed, ghost, createTrackSigningKey)
    const restored = await parseSharedTrackImport(reply)
    expect(restored).toMatchObject({ signedSource: signed, signedChallengeSource: reply })
    expect(importedTrack(restored)).toMatchObject({ sceneryZones: meadowZones, cityscapeAppearance: { sceneryZones: cityZones } })
    expect(await serializeSignedTrack(importedTrack(restored), createTrackSigningKey, signed)).toBe(signed)
    expect(courseIdentity(importedTrack(await parseReplayTrackImport(reply)))).toBe(courseIdentity(circuit))
  })

  it('backs up and re-exports large authored layers for publication while freezing race fields only', async () => {
    const track: Track = { ...circuit, origin: 'local', sceneryZones: zoneLayer('rocky'),
      cityscapeAppearance: { sceneryZones: zoneLayer('city-park') } }
    const stored = JSON.stringify(encodeStoredCourse(track))
    const exported = requireFixture(await prepareOwnedCupTrack(stored, track.id))
    expect(describeBackup('owner', exported.content, 1).revision).toBe(digest(exported.content))
    const validated = await validateTrack(exported.content)
    expect(validated).toMatchObject({ valid: true, course: courseIdentity(circuit), track: {
      sceneryZones: track.sceneryZones, cityscapeAppearance: track.cityscapeAppearance,
    } })
    const cupId = `official-event-${digest(exported.content)}`
    const frozen = await prepareCupCourse(exported.content, cupId)
    const plain = await prepareCupCourse(serializeTrack(circuit).content, cupId)
    expect(frozen).toMatchObject({ valid: true })
    expect(frozen).toEqual(plain)
  })

  it('drops malformed cells and over-budget layers while accepting duplicate coordinates with the last valid cell', async () => {
    const first = requireFixture(zones[0])
    const last = { ...first, kind: 'rocky' as const }
    const bound = ZONE_WORLD_LIMIT / ZONE_CELL_SIZE
    const malformed = [
      null, first, last, { ...first, x: 0.5 }, { ...first, x: bound }, { ...first, y: -bound - 1 },
      { ...first, kind: 'erase' }, { ...first, density: 0 }, { ...first, density: 101 },
      { ...first, seed: 256 }, { ...first, seed: 1.5 }, { ...first, seed: -1 }, { ...first, seed: null },
    ]
    expect(decodeTrack({ ...circuit, sceneryZones: malformed }, 1)?.sceneryZones).toEqual([last])
    const full = Array.from({ length: MAX_ZONE_CELLS }, (_, x) => ({ ...first, x: x - bound, y: bound - 1 }))
    const serialized = serializeTrack({ ...circuit, sceneryZones: full }).content
    expect(importedTrack(await parseSharedTrackImport(serialized)).sceneryZones).toEqual(full)
    expect(decodeTrack({ ...circuit, sceneryZones: [...full, first] }, 1)).toEqual(circuit)
    expect(decodeTrack({ ...circuit, sceneryZones: [] }, 1)).toEqual(circuit)
  })

  it('marks the editor dirty and preserves the creator replay through undo, save and erase', () => {
    const original = { ...circuit, raceRevision: 42, creatorChallenge: ghost }
    const { open } = repository()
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
    const zone: ZoneCell = { x: 0, y: 0, density: 80, seed: 0, kind: 'forest' }
    expect(apply({ type: 'set-scenery-zones', zones: [zone] })).toMatchObject({ sceneryZones: [zone], raceRevision: 42, updatedAt: 100 })
    expect(track.creatorChallenge).toBe(ghost)
    expect(session.isDirty(track, original)).toBe(true)
    expect(session.isDirty(apply({ type: 'undo' }), original)).toBe(false)
    expect(apply({ type: 'redo' }).creatorChallenge).toBe(ghost)
    expect(session.save(track)).toBe(true)
    expect(session.isDirty(track, open().find(track.id))).toBe(false)
    expect(apply({ type: 'set-scenery-zones', zones: [] })).not.toHaveProperty('sceneryZones')
    expect(track.raceRevision).toBe(42)
    expect(track.creatorChallenge).toBe(ghost)
  })
})
