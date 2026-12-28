import { describe, expect, it } from 'vitest'
import { selectReceivedChallenge } from '@/application/library/canonicalChallengeTrack'
import { challengeCourseLayout } from '@/application/library/challengeCourseIdentity'
import { decodeReplayTrackExport, parseReplayTrackImport, parseSharedTrackImport, parseTrackImport, type TrackImportResult } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { packTrack, TrackReceiver } from '@/application/multiplayer/trackTransfer'
import type { KeyValueStore } from '@/application/ports/storage'
import type { Track } from '@/domain/model'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { encodeStoredCourse } from '@/domain/track/splitStorage'
import { MAX_PAINT_CHUNKS, MAX_PAINT_TILE_INDEX, PAINT_ALPHABET, PAINT_GRID } from '@/domain/track/texturePaint'
import { decodeTexturePaint } from '@/domain/track/texturePaintCodec'
import { decodeTrack, TRACK_EXPORT_FORMAT, trackExportFormatVersion } from '@/domain/track/trackCodec'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

const circuit = requireFixture(decodeTrack(splitStage(), 1))
const paintData = 'BPRZafhv'.padEnd(PAINT_GRID ** 2, 'A')
const paint = [{ x: -1, y: 2, data: paintData }, { x: MAX_PAINT_TILE_INDEX, y: -MAX_PAINT_TILE_INDEX, data: paintData }]
const painted: Track = { ...circuit, texturePaint: paint }

function importedTrack(result: TrackImportResult): Track {
  if (!result.ok) throw new Error(result.message)
  return result.track
}

describe('grass texture paint persistence', () => {
  it('accepts precisely the canonical coverage samples in the wire alphabet', () => {
    const accepted = [...PAINT_ALPHABET].filter(sample => decodeTexturePaint([
      { x: 0, y: 0, data: `B${sample}`.padEnd(PAINT_GRID ** 2, 'A') },
    ]))
    const canonicalIndices = [...PAINT_ALPHABET].filter((_, index) => index === 0 || (index < 48 && (index & 15) !== 0))
    expect(accepted).toEqual(canonicalIndices)
  })

  it('preserves paint in compact split storage, library reload and unsigned transfers', async () => {
    const data = new Map<string, string>()
    const storage: KeyValueStore = {
      get: key => data.get(key) ?? null,
      set: (key, value) => { data.set(key, value); return true },
      remove: key => data.delete(key),
    }
    const packed = encodeStoredCourse(painted)
    expect(packed).not.toHaveProperty('points')
    expect(decodeTrack(packed, 1)).toEqual(painted)
    expect(new BrowserTrackRepository(storage).save(painted)).toBe(true)
    expect(new BrowserTrackRepository(storage).find(painted.id)?.texturePaint).toEqual(paint)

    const { content } = serializeTrack(painted)
    expect(importedTrack(parseTrackImport(content)).texturePaint).toEqual(paint)
    const receiver = new TrackReceiver()
    let received: Track | null = null
    for (const packet of await packTrack(painted)) {
      received = await receiver.receive(Uint8Array.from(packet))
    }
    expect(received?.texturePaint).toEqual(paint)
  })

  it('inherits paint from the signed original and omits it from every replay import path', async () => {
    expect(courseIdentity(painted)).toBe(courseIdentity(circuit))
    expect(challengeCourseLayout(painted)).toBe(challengeCourseLayout(circuit))
    const unsigned = serializeTrack(painted).content
    expect(importedTrack(decodeReplayTrackExport(JSON.parse(unsigned)))).not.toHaveProperty('texturePaint')
    const signed = await serializeSignedTrack(painted, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(signed, {
      car: 'red', laps: 1, time: 1,
      frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
      ],
    }, createTrackSigningKey)
    const result = await parseSharedTrackImport(reply)
    expect(result).toMatchObject({ signedSource: signed, signedChallengeSource: reply })
    if (!result.ok || !result.signedSource) throw new Error('Missing verified original.')
    const original = { ...result.track, signedSource: result.signedSource }
    expect(original.texturePaint).toEqual(paint)
    const challengeOrigin = { owner: 'recipient', id: `1234567890123:${'0'.repeat(64)}` }
    const selected = selectReceivedChallenge(circuit, original, challengeOrigin)
    expect(selected.id).toBe(circuit.id)
    expect(selected.texturePaint).toEqual(paint)
    expect(importedTrack(await parseReplayTrackImport(reply))).not.toHaveProperty('texturePaint')
  })

  it('bounds work and drops malformed, empty and duplicate chunks while keeping the course playable', async () => {
    const first = requireFixture(paint[0])
    const texturePaint = [
      null, first, { ...first, data: 'v'.repeat(PAINT_GRID ** 2) },
      { ...first, x: 2, data: '' }, { ...first, x: 3, data: 'A'.repeat(PAINT_GRID ** 2) },
      { ...first, x: 4, data: 'Q'.repeat(PAINT_GRID ** 2) },
      { ...first, x: 5, data: `${paintData.slice(1)}\n` },
      { ...first, x: 0.5 }, { ...first, y: MAX_PAINT_TILE_INDEX + 1 },
    ]
    const track = { ...circuit, texturePaint }
    expect(decodeTrack(track, 1)?.texturePaint).toEqual([first])
    const shared = JSON.stringify({ format: TRACK_EXPORT_FORMAT, formatVersion: trackExportFormatVersion(track), track })
    expect(importedTrack(await parseSharedTrackImport(shared)).texturePaint).toEqual([first])

    const fullPaint = Array.from({ length: MAX_PAINT_CHUNKS }, (_, x) => ({ x, y: 0, data: paintData }))
    const full = { ...circuit, texturePaint: fullPaint }
    expect(importedTrack(await parseSharedTrackImport(serializeTrack(full).content)).texturePaint).toEqual(fullPaint)
    expect(decodeTrack({ ...circuit, texturePaint: [...fullPaint, first] }, 1)).toEqual(circuit)
    expect(decodeTrack({ ...circuit, texturePaint: { ...first } }, 1)).toEqual(circuit)
  })
})
