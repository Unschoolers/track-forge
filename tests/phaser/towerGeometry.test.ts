import { describe, expect, it } from 'vitest'
import { DISTRICT_COUNTS } from '@/presentation/environments/districtCatalog'
import { districtRoof } from '@/presentation/environments/districtSheet'
import { crownKey, roofKey } from '@/presentation/environments/cityscape/towerAtlas'
import { TowerGeometry } from '@/phaser/rendering/towerGeometry'
import type { ZoneItem } from '@/presentation/environments/zoneItem'

const site: ZoneItem = {
  x: -256, y: 128, size: 120, angle: 0, variant: 5, finish: 3, phase: 0,
  feature: 'downtown-block', kind: 'city-downtown',
}

function projectLot(item: ZoneItem, night = true) {
  const frame = (key: number) => {
    const u = key === roofKey(item) ? .25 : key === crownKey(item.variant) ? .5 : 0
    return { u, v: .125, w: .125, h: .125 }
  }
  return new TowerGeometry(item, { frame }, night)
}

function centerX(vertices: number[], u: number): number {
  const start = vertices.findIndex((value, index) => index % 4 === 2 && value === u) - 2
  if (start < 0) throw new Error('Missing roof quad')
  return ((vertices[start] ?? NaN) + (vertices[start + 8] ?? NaN)) / 2
}

describe('Downtown projection', () => {
  it('keeps the glass over the roof, increases its travel with height and reverses at the optical center', () => {
    const tower = projectLot(site)
    const { vertices, x, y } = tower
    tower.project(x, y, 0)
    expect(centerX(vertices, .25)).toBeCloseTo(0)
    expect(centerX(vertices, .5)).toBeCloseTo(0)
    tower.project(x - 200, y, 0)
    const crown = centerX(vertices, .5)
    expect(centerX(vertices, .25)).toBeGreaterThan(0)
    expect(centerX(vertices, .25)).toBeLessThan(crown)
    tower.project(x + 200, y, 0)
    expect(centerX(vertices, .5)).toBeCloseTo(-crown)
    expect(tower.vertices).toBe(vertices)
  })

  it('leaves the feet fixed while the visible face changes, with the top of the atlas facing up', () => {
    const tower = projectLot(site)
    tower.project(tower.x, tower.y - 120, 0)
    const { vertices } = tower
    const feet = vertices.slice(4, 6)
    const a = tower.indices.slice()
    expect(vertices[3]).toBeGreaterThan(vertices[7] ?? NaN)
    tower.project(tower.x, tower.y + 120, 0)
    expect(vertices.slice(4, 6)).toEqual(feet)
    expect(tower.indices).not.toEqual(a)
  })

  it('resumes the same fan pose from race time when a tower re-enters view', () => {
    const item = { ...site, phase: .42, angle: 1.6 }
    const tower = projectLot(item, false)
    tower.project(0, 0, 0)
    const first = tower.vertices.slice()
    tower.project(0, 0, 725)
    expect(tower.vertices).not.toEqual(first)
    const resumed = projectLot(item, false)
    resumed.project(0, 0, 725)
    expect(resumed.vertices).toEqual(tower.vertices)
    expect(resumed.indices).toEqual(tower.indices)
  })

  it('pulses one beacon on the broadcast mast at night and keeps the daylight mesh still', () => {
    const mast = { ...site, variant: 7 }
    const day = projectLot(mast, false)
    const night = projectLot(mast)
    day.project(0, 0, 0)
    night.project(0, 0, 0)
    expect(night.indices).toHaveLength(day.indices.length + 8)
    night.project(0, 0, 1_000)
    expect(night.indices).toEqual(day.indices)
  })

  it('contains all eight projected silhouettes and fittings in the existing lot bounds even at the far edge', () => {
    for (let variant = 0; variant < DISTRICT_COUNTS['downtown-block']; variant++) {
      const tower = projectLot({ ...site, variant })
      const offset = districtRoof('downtown-block', variant).y * site.size / 100
      for (const direction of [-1, 1]) {
        tower.project(tower.x, tower.y + direction * 50000, 0)
        const { vertices, indices } = tower
        expect(indices.length % 8).toBe(0)
        for (let i = 0; i < indices.length; i += 4) {
          const vertex = (indices[i] ?? -1) * 4
          const y = (vertices[vertex + 1] ?? NaN) * tower.scale + offset
          expect(Math.abs(y)).toBeLessThanOrEqual(site.size * .75)
        }
      }
    }
  })
})
