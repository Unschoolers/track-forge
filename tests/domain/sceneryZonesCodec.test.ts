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
  it('keeps legacy layers untouched and encodes the first cell beyond the old limit independently', () => {
    const sceneryZones = zoneLayer('dark-forest', LEGACY_ZONE_CELLS)
    const legacy = { ...splitStage(), sceneryZones, cityscapeAppearance: { sceneryZones: zoneLayer('city-park', LEGACY_ZONE_CELLS) } }
    expect(encodeTrackZones(legacy)).toBe(legacy)
    const city = zoneLayer('city-park', LEGACY_ZONE_CELLS + 1)
    const packed = encodeTrackZones({ ...legacy, cityscapeAppearance: { sceneryZones: city } })
    expect(packed.sceneryZones).toBe(sceneryZones)
    expect(packed.cityscapeAppearance?.sceneryZones).toMatchObject({ version: 1 })
    const cells = decodeSceneryZones(packed.cityscapeAppearance?.sceneryZones, 'cityscape')
    expect(cells).toHaveLength(city.length)
    expect(cells?.at(-1)).toEqual(city.at(-1))
    expect(decodeSceneryZones(packed.cityscapeAppearance?.sceneryZones)).toBeUndefined()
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
