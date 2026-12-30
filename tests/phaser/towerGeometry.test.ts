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
  const start = vertices.findIndex((value, index) => index % 16 === 2 && value >= u && value < u + .125) - 2
  if (start < 0) throw new Error('Missing roof quad')
  // Interpolate the original optical centre inside the trimmed quad.
  const left = vertices[start + 2] ?? NaN, right = vertices[start + 10] ?? NaN
  const at = (u + .0625 - left) / (right - left)
  return (vertices[start] ?? NaN) * (1 - at) + (vertices[start + 8] ?? NaN) * at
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

  it('keeps the original texel scale and removes transparent coverage on all eight roofs and crowns', () => {
    let area = 0
    for (let variant = 0; variant < DISTRICT_COUNTS['downtown-block']; variant++) {
      const tower = projectLot({ ...site, variant })
      tower.project(tower.x, tower.y, 0)
      const v = tower.vertices
      for (const u of [.25, .5]) {
        expect(centerX(v, u)).toBeCloseTo(0)
        const left = v.findIndex((value, i) => i % 16 === 2 && value >= u && value < u + .125) - 2
        const width = (v[left + 8] ?? NaN) - (v[left] ?? NaN)
        const height = (v[left + 5] ?? NaN) - (v[left + 1] ?? NaN)
        const du = ((v[left + 10] ?? NaN) - (v[left + 2] ?? NaN)) / .125
        const dv = ((v[left + 3] ?? NaN) - (v[left + 7] ?? NaN)) / .125
        expect(width * tower.scale).toBeCloseTo(site.size * .84 * du)
        expect(height * tower.scale).toBeCloseTo(site.size * .84 * dv)
        area += du * dv
      }
    }
    expect(area / 16).toBeLessThan(.65)
  })

  it('encloses each unshifted roof, wall, rotating fan and beacon in the tighter culling box', () => {
    for (let variant = 0; variant < DISTRICT_COUNTS['downtown-block']; variant++) {
      const tower = projectLot({ ...site, variant })
      const bounds = tower.footprint()
      expect(bounds.right - bounds.left).toBeLessThan(site.size * .84)
      for (const time of [0, 362.5]) {
        tower.project(tower.x, tower.y, time)
        for (let i = 0; i < tower.vertices.length; i += 4) {
          const x = Math.abs(tower.vertices[i] ?? NaN) * tower.scale
          const y = Math.abs(tower.vertices[i + 1] ?? NaN) * tower.scale
          expect(x).toBeLessThanOrEqual(bounds.right - tower.x + 1e-8)
          expect(y).toBeLessThanOrEqual(bounds.bottom - tower.y + 1e-8)
        }
      }
    }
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
