import { describe, expect, it } from 'vitest'
import { decodeTrackExport } from '@/application/library/trackImport'
import { TRACK_EXPORT_FORMAT, TRACK_EXPORT_FORMAT_VERSION } from '@/domain/track/trackCodec'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'

const track = createStarterTrack(asTrackId('legacy-crossing'), 1)
const decode = (elevations: unknown) => decodeTrackExport({
  format: TRACK_EXPORT_FORMAT,
  formatVersion: TRACK_EXPORT_FORMAT_VERSION,
  track: { ...track, version: 6, elevations },
})

describe('legacy crossing file import', () => {
  it('migrates a valid saved legacy crossing onto its upper segment', () => {
    const imported = decode([
      { firstSegment: 2, secondSegment: 8, upperSegment: 8 },
      { firstSegment: 8, secondSegment: 2, upperSegment: 8 },
    ])
    expect(imported.ok).toBe(true)
    if (!imported.ok) return
    expect(imported.track.points[8]?.structure).toBe('overpass')
    expect(imported.track.points[2]?.structure).toBe('surface')
  })

  it.each([
    { elevations: [{ firstSegment: -1, secondSegment: 8, upperSegment: 8 }] },
    { elevations: [{ firstSegment: 2, secondSegment: 99, upperSegment: 2 }] },
    { elevations: [{ firstSegment: 2, secondSegment: track.points.length - 1, upperSegment: 2 }] },
    { elevations: [{ firstSegment: 2, secondSegment: 8, upperSegment: 7 }] },
    { elevations: [
      { firstSegment: 2, secondSegment: 8, upperSegment: 8 },
      { firstSegment: 8, secondSegment: 2, upperSegment: 2 },
    ] },
  ])('rejects invalid or inconsistent legacy crossing metadata: %j', ({ elevations }) => {
    expect(decode(elevations)).toEqual({
      ok: false,
      message: 'The shared track has invalid legacy crossing elevations.',
    })
  })

  it('rejects a malformed elevation collection instead of dropping it', () => {
    expect(decode({ firstSegment: 2, secondSegment: 8, upperSegment: 8 })).toMatchObject({
      ok: false,
      message: 'The shared track has invalid legacy crossing elevations.',
    })
  })
})
