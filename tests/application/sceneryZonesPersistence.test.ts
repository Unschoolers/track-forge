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
import { MAX_ZONE_CELLS, ZONE_CELL_SIZE, ZONE_KINDS, ZONE_WORLD_LIMIT, type ZoneCell } from '@/domain/track/sceneryZones'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { decodeRaceTrack, decodeTrack } from '@/domain/track/trackCodec'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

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
  return () => new BrowserTrackRepository(storage)
}

describe('scenery zone persistence', () => {
  it('keeps all five zone kinds through split storage, library reload, file import and Nearby sharing', async () => {
    const open = repository()
    expect(open().save(painted)).toBe(true)
    const reloaded = open().find(painted.id)
    expect(reloaded?.sceneryZones).toEqual(zones)
    expect(decodeTrack(encodeStoredCourse(painted), 1)?.sceneryZones).toEqual(zones)
    expect(importedTrack(parseTrackImport(serializeTrack(painted).content)).sceneryZones).toEqual(zones)

    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(painted)) {
      received = await receiver.receive(Uint8Array.from(packet))
    }
    expect(received?.sceneryZones).toEqual(zones)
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
