import { describe, expect, it } from 'vitest'
import { LEGACY_ZONE_CELLS, MAX_ZONE_CELLS, ZONE_CELL_SIZE, ZONE_WORLD_LIMIT } from '@/domain/track/sceneryZones'
import { decodeSceneryZones, encodeTrackZones } from '@/domain/track/sceneryZonesCodec'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'
import { splitStage } from '../fixtures/splitStage'

function row(y: number, x: number, length: number) {
  return [y, x, length, 'forest', 40, 0]
}

const edge = ZONE_WORLD_LIMIT / ZONE_CELL_SIZE

describe('compact scenery rows', () => {
  it('round-trips the three Meadow field brushes and confines them to Meadow', () => {
    const brushes = ['pasture', 'orchard', 'small-town'] as const
    const fields = brushes.flatMap((kind, index) => [0, 1].map(offset => ({
      x: -5 + offset, y: 7 + index, kind, density: 70 + index, seed: 238 + index,
    })))
    const small = encodeTrackZones({ ...splitStage(), sceneryZones: fields }).sceneryZones
    expect(small).toBe(fields)
    expect(decodeSceneryZones(small, 'grass')).toEqual(fields)

    const combined = [...zoneLayer('spectators', LEGACY_ZONE_CELLS), ...fields]
    const packed = encodeTrackZones({ ...splitStage(), sceneryZones: combined }).sceneryZones
    if (!packed || !('rows' in packed)) throw new Error('Expected compact Meadow rows')
    expect(packed.rows.slice(-brushes.length)).toEqual(brushes.map((kind, index) =>
      [7 + index, -5, 2, kind, 70 + index, 238 + index]))
    expect(decodeSceneryZones(packed, 'grass')).toEqual(combined)
    for (const environment of ['cityscape', 'desert', 'kids-room'] as const) {
      expect(decodeSceneryZones(small, environment)).toBeUndefined()
      expect(decodeSceneryZones(packed, environment)).toBeUndefined()
    }
  })

  it.each([
    ['cityscapeAppearance', 'city-park', 'cityscape'], ['desertAppearance', 'desert-strip', 'desert'],
  ] as const)('keeps legacy arrays untouched and packs large %s layers independently', (key, kind, environmentId) => {
    const sceneryZones = zoneLayer('dark-forest', LEGACY_ZONE_CELLS)
    const legacy = { ...splitStage(), sceneryZones, [key]: { sceneryZones: zoneLayer(kind, LEGACY_ZONE_CELLS) } }
    expect(encodeTrackZones(legacy)).toBe(legacy)
    const zones = zoneLayer(kind, LEGACY_ZONE_CELLS + 1)
    const packed = encodeTrackZones({ ...legacy, [key]: { sceneryZones: zones } })
    expect(packed.sceneryZones).toBe(sceneryZones)
    expect(packed[key]?.sceneryZones).toMatchObject({ version: 1 })
    const cells = decodeSceneryZones(packed[key]?.sceneryZones, environmentId)
    expect(cells).toEqual(zones)
    expect(decodeSceneryZones(packed[key]?.sceneryZones)).toBeUndefined()
  })

  it('merges consecutive matching styles only, preserving gaps, signs and last-cell wins', () => {
    const base = { x: -4, y: -100, kind: 'forest', density: 40, seed: 0 } as const
    const cells = [
      ...zoneLayer('wetlands', LEGACY_ZONE_CELLS).reverse(),
      { ...base, x: -3 }, base, { ...base, x: -2, density: 41 }, { ...base, x: -1, density: 41, seed: 1 },
      { ...base, x: 0 }, { ...base, x: 0, kind: 'rocky' as const }, { ...base, x: 2 },
    ]
    const packed = encodeTrackZones({ ...splitStage(), sceneryZones: cells }).sceneryZones
    if (!packed || !('rows' in packed)) throw new Error('Expected compact rows')
    expect(packed.rows.slice(0, 5)).toEqual([
      row(-100, -4, 2), [-100, -2, 1, 'forest', 41, 0], [-100, -1, 1, 'forest', 41, 1],
      [-100, 0, 1, 'rocky', 40, 0], row(-100, 2, 1),
    ])
    expect(decodeSceneryZones(packed)).toEqual(decodeSceneryZones(cells))
  })

  it('rejects an entire malformed layer before expanding even its valid prefix', () => {
    const prefix = row(-1, -2, 2)
    for (const invalid of [
      null, [], row(0, 0, -1), row(0, 0, 0), row(0, 0, 1.2), row(0, 0, Number.MAX_SAFE_INTEGER + 1),
      row(0, edge - 1, 2), row(edge, 0, 1), row(0, -edge - 1, 1), row(-1, -1, 1), row(-2, 1, 1),
      row(0, 0, MAX_ZONE_CELLS - 1), [...row(0, 0, 1), 1], [0, 0, 1, 'forest', 101, 1],
      [0, 0, 1, 'forest', 1, 256], [0, 0, 1, 'unknown', 40, 0],
    ]) {
      expect(decodeSceneryZones({ version: 1, rows: [prefix, invalid] })).toBeUndefined()
    }
    expect(decodeSceneryZones({ version: 2, rows: [prefix] })).toBeUndefined()
    expect(decodeSceneryZones({ version: 1, rows: [] })).toBeUndefined()
  })

  it('allows the exact decoded bound including signed edge cells', () => {
    const zones = decodeSceneryZones({ version: 1, rows: [row(-edge, -edge, MAX_ZONE_CELLS - 1), row(edge - 1, edge - 1, 1)] })
    expect(zones).toHaveLength(MAX_ZONE_CELLS)
    expect(zones?.at(-1)?.x).toBe(edge - 1)
  })
})
