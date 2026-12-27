import { describe, expect, it } from 'vitest'
import { decodeReplayTrackExport, parseReplayTrackImport, parseSharedTrackImport, parseTrackImport, type TrackImportResult } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import type { KeyValueStore } from '@/application/ports/storage'
import { asTrackId, type Track } from '@/domain/model'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { ROAD_DECORATIONS } from '@/domain/track/roadDecoration'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { decodeTrack, TRACK_EXPORT_FORMAT, TRACK_EXPORT_FORMAT_VERSION } from '@/domain/track/trackCodec'
import { serializeTrack } from '@/infrastructure/export/trackExport'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { requireFixture } from '../fixtures/requireFixture'

const legacy = { ...createStarterTrack(asTrackId('road-decoration-roundtrip'), 1), version: 7 }
const plain = requireFixture(decodeTrack(legacy, 1))
const decorated: Track = {
  ...plain,
  points: plain.points.map((point, index) => {
    const decoration = ROAD_DECORATIONS[index]
    return decoration ? { ...point, decoration } : point
  }),
}

function memoryStore(): KeyValueStore {
  const data = new Map<string, string>()
  return {
    get: key => data.get(key) ?? null,
    set: (key, value) => { data.set(key, value); return true },
    remove: key => data.delete(key),
  }
}

function importedTrack(result: TrackImportResult): Track {
  if (!result.ok) throw new Error(result.message)
  return result.track
}

describe('road decoration persistence', () => {
  it('preserves every decoration and the rest of each control point after saving and reloading', () => {
    const storage = memoryStore()
    expect(new BrowserTrackRepository(storage).save(decorated)).toBe(true)
    expect(new BrowserTrackRepository(storage).find(decorated.id)?.points).toEqual(decorated.points)
  })

  it('round-trips unsigned decorations through both import entry points with the existing envelope', async () => {
    const { content } = serializeTrack(decorated)
    expect(JSON.parse(content)).toMatchObject({ format: 'trackforge-track', formatVersion: 1 })
    expect(importedTrack(parseTrackImport(content)).points).toEqual(decorated.points)
    const shared = await parseSharedTrackImport(content)
    expect(importedTrack(shared).points).toEqual(decorated.points)
    expect(shared).not.toHaveProperty('signedSource')
  })

  it('keeps authored artwork outside ranked and frozen Cup replay geometry', async () => {
    const { content } = serializeTrack(decorated)
    expect(courseIdentity(decorated)).toBe(courseIdentity(plain))
    expect(importedTrack(decodeReplayTrackExport(JSON.parse(content))).points).toEqual(plain.points)
    expect(importedTrack(await parseReplayTrackImport(content)).points).toEqual(plain.points)
    const signed = await serializeSignedTrack(decorated, createTrackSigningKey)
    expect(importedTrack(await parseReplayTrackImport(signed)).points).toEqual(plain.points)
  })

  it('preserves signed decorations and requires the original signed payload', async () => {
    const content = await serializeSignedTrack(decorated, createTrackSigningKey)
    const envelope: unknown = JSON.parse(content)
    expect(envelope).toMatchObject({ format: 'trackforge-track', formatVersion: 2 })
    const shared = await parseSharedTrackImport(content)
    expect(importedTrack(shared).points).toEqual(decorated.points)
    expect(shared).toHaveProperty('signedSource', content)

    if (!envelope || typeof envelope !== 'object') throw new Error('Missing signed track envelope')
    const points = decorated.points.map((point, index) => index === 0 ? { ...point, decoration: 'parking' } : point)
    const edited = JSON.stringify({ ...envelope, track: { ...decorated, points } })
    await expect(parseSharedTrackImport(edited)).resolves.toMatchObject({ ok: false, message: expect.stringContaining('Invalid track signature') })
  })

  it('restores decorations from the verified original when importing a signed ghost reply', async () => {
    const original = await serializeSignedTrack(decorated, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(original, {
      car: 'red', laps: 1, time: 1,
      frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
      ],
    }, createTrackSigningKey)

    const imported = await parseSharedTrackImport(reply)
    expect(importedTrack(imported).points).toEqual(decorated.points)
    expect(imported).toMatchObject({ signedSource: original, signedChallengeSource: reply })
  })

  it('loads legacy undecorated points and discards malformed decorations without discarding valid points', async () => {
    const invalid = ['erase', 'Crosswalk', 'unknown', 17, null, { kind: 'crosswalk' }, ['cones']]
    const malformed = {
      ...decorated,
      points: decorated.points.map((point, index) => index < invalid.length ? { ...point, decoration: invalid[index] } : point),
    }
    const expected = [...plain.points.slice(0, invalid.length), ...decorated.points.slice(invalid.length)]
    expect(decodeTrack(malformed, 1)?.points).toEqual(expected)

    const envelope = { format: TRACK_EXPORT_FORMAT, formatVersion: TRACK_EXPORT_FORMAT_VERSION }
    const invalidContent = JSON.stringify({ ...envelope, track: malformed })
    expect(importedTrack(parseTrackImport(invalidContent)).points).toEqual(expected)
    expect(importedTrack(await parseSharedTrackImport(invalidContent)).points).toEqual(expected)

    const legacyContent = JSON.stringify({ ...envelope, track: legacy })
    const legacyPoints = importedTrack(await parseSharedTrackImport(legacyContent)).points
    expect(legacyPoints).toEqual(plain.points)
    expect(legacyPoints.some(point => Object.hasOwn(point, 'decoration'))).toBe(false)
  })
})
