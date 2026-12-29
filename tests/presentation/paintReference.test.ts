import { describe, expect, it } from 'vitest'
import { createTrackSigningKey, serializeSignedTrack, serializeSignedTrackReply } from '@/application/library/trackSignature'
import { asTrackId, type CreatorGhostChallenge, type Track } from '@/domain/model'
import { MAX_ZONE_DENSITY, type ZoneCell } from '@/domain/track/sceneryZones'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { trackFileContent } from '@/domain/track/trackFile'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { prepareSceneryZones } from '@/presentation/environments/zonePresentation'
import { paintReference } from '../../qa/visual/paintReference'
import { requireFixture } from '../fixtures/requireFixture'

const starter = createStarterTrack(asTrackId('paint-reference-fixture'), 1)
const paintSample = 'B'.padEnd(PAINT_SAMPLES, 'A')
const forest: ZoneCell = { kind: 'forest', x: 20, y: 0, seed: 5, density: MAX_ZONE_DENSITY }
const oldTown: ZoneCell = { kind: 'city-old-town', x: 160, y: 0, seed: 5, density: MAX_ZONE_DENSITY }
const park: ZoneCell = { kind: 'city-park', x: -16, y: -16, seed: 73, density: MAX_ZONE_DENSITY }

function patch(origin: ZoneCell, width: number, height: number): ZoneCell[] {
  return Array.from({ length: width * height }, (_, index) => ({
    ...origin, x: origin.x + index % width, y: origin.y + Math.floor(index / width),
  }))
}

const meadow: Track = {
  ...starter,
  name: 'Paint Reference Fixture',
  creator: { id: 'synthetic-credit', name: 'Synthetic Creator' },
  trees: [{ x: 500, y: 700 }],
  scenery: [
    { kind: 'grass-shrub', x: 502, y: 703 },
    { kind: 'grass-boulder', x: 520, y: 710 },
    { kind: 'grass-boulder', x: 590, y: 701 },
  ],
  sceneryZones: patch(forest, 4, 4),
  texturePaint: [{ x: -1, y: 0, data: paintSample }],
  cityscapeAppearance: { sceneryZones: [oldTown] },
}

describe('paint reference', () => {
  it('reports the active Meadow layer and distinguishes authored objects from generated scenery', async () => {
    expect(await paintReference(trackFileContent(meadow))).toEqual({
      environment: 'grass',
      name: meadow.name,
      zoneCells: 16,
      paintChunks: 1,
      trees: 1,
      propsByKind: { 'grass-boulder': 2, 'grass-shrub': 1 },
      placementsByKind: { forest: 14 },
      placementsByFeature: { flowers: 4, log: 1, pine: 4, shrub: 4, tree: 1 },
      finishes: [],
    })
  })

  it('groups placed Cityscape paint by exact feature, variant and finish in stable order', async () => {
    const sceneryZones = [...patch(oldTown, 40, 8), ...patch(park, 32, 32)]
    const city: Track = {
      ...meadow, environmentId: 'cityscape', trees: [], scenery: [], cityscapeAppearance: { sceneryZones },
    }
    const report = await paintReference(trackFileContent(city))
    const placements = requireFixture(prepareSceneryZones(city, buildTrackGeometry(city))).all()
    const rows = report.finishes.map(({ feature, variant, finish, count }) => {
      const matches = placements.filter(item => item.feature === feature && item.variant === variant && item.finish === finish)
      expect(count).toBe(matches.length)
      return `${feature}:${String(variant).padStart(2, '0')}:${finish}`
    })

    expect(report.environment).toBe('cityscape')
    expect(report.zoneCells).toBe(sceneryZones.length)
    expect(report.paintChunks).toBe(0)
    expect(Object.keys(report.placementsByKind)).toEqual(['city-old-town', 'city-park'])
    expect(report.placementsByFeature).toEqual(expect.objectContaining({ 'old-town-block': expect.any(Number), shrub: expect.any(Number) }))
    expect(report.finishes.map(row => row.feature)).toContain('city-bench')
    expect(report.finishes.some(row => row.count > 1)).toBe(true)
    expect(report.finishes.reduce((total, row) => total + row.count, 0)).toBe(placements.filter(item => item.finish !== undefined).length)
    expect(rows).toEqual([...new Set(rows)].sort())
  })

  it('accepts signed exports and signed replies without returning creator or ghost data', async () => {
    const ghost: CreatorGhostChallenge = { car: 'red', laps: 1, time: 1, frames: [
      { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
    ] }
    const source = await serializeSignedTrack(meadow, createTrackSigningKey)
    const reply = await serializeSignedTrackReply(source, ghost, createTrackSigningKey)
    const expected = await paintReference(trackFileContent(meadow))

    expect(await paintReference(source)).toEqual(expected)
    expect(await paintReference(reply)).toEqual(expected)
    await expect(paintReference(source.replace(meadow.name, 'Altered Name'))).rejects.toThrow('Invalid track signature')
  })

  it('rejects malformed exports through the production importer', async () => {
    await expect(paintReference('invalid JSON')).rejects.toThrow('Invalid track JSON file')
  })
})
