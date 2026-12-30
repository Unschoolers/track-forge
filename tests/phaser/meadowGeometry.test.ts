import { describe, expect, it } from 'vitest'
import { ZONE_KINDS } from '@/domain/track/sceneryZones'
import { MeadowGeometry } from '@/phaser/rendering/meadowGeometry'
import { hasMeadowLayer, planMeadowAtlas } from '@/presentation/environments/meadow/meadowAtlas'
import { meadowKey } from '@/presentation/environments/meadow/meadowPanels'
import type { ZoneItem } from '@/presentation/environments/zoneItem'

const sites = {
  forest: ['tree', 'birch', 'pine'],
  'dark-forest': ['tree', 'birch', 'pine'],
  rocky: ['outcrop'],
  wetlands: ['reeds', 'lilies'],
  orchard: ['fruit-tree'],
  pasture: ['cow', 'farmstead'],
  'small-town': ['cottage', 'market'],
  spectators: ['crowd'],
} satisfies Record<typeof ZONE_KINDS[number], ZoneItem['feature'][]>

function lot(kind: ZoneItem['kind'], feature: ZoneItem['feature'], variant = 0): ZoneItem {
  return { kind, feature, variant, x: 0, y: 0, angle: 0, phase: 0, size: 100 }
}

function varieties(kind: ZoneItem['kind'], feature: ZoneItem['feature']) {
  if (feature !== 'cottage') return Array.from({ length: 4 }, (_, variant) => lot(kind, feature, variant))
  return Array.from({ length: 48 }, (_, index) => ({
    ...lot(kind, feature, Math.floor(index / 6)), finish: index % 6,
  }))
}

function catalogue() {
  return ZONE_KINDS.flatMap(kind => sites[kind].flatMap(feature => varieties(kind, feature)))
}

function mesh(item: ZoneItem, night = false) {
  const plan = planMeadowAtlas([item], night).plans.get(meadowKey(item))
  if (!plan) throw new Error('Missing Meadow test plan')
  return new MeadowGeometry(item, plan)
}

function snapshot(geometry: MeadowGeometry, time: number) {
  geometry.project(0, 0, time)
  // Each Mesh2D triangle stores three vertex indices followed by its texture page.
  return geometry.indices.map((i, slot) => slot % 4 === 3 ? i : geometry.vertices.slice(i * 4, i * 4 + 4))
}

describe('Meadow race artwork', () => {
  it.each([true, false])('packs all eight zones and finishes with a transparent gutter (night %s)', night => {
    const items = catalogue()
    expect(items.every(hasMeadowLayer)).toBe(true)
    const { page, plans } = planMeadowAtlas(items, night)
    expect(plans.size).toBe(items.length)
    expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(2048)
    const { cells } = page
    for (const [i, c] of cells.entries()) {
      expect(c.x + c.width).toBeLessThan(page.width)
      expect(c.y + c.height).toBeLessThan(page.height)
      expect(cells.slice(i + 1).every(next =>
        next.x > c.x + c.width || next.y > c.y + c.height,
      )).toBe(true)
    }
    expect(cells.filter(c => c.art.key === 'sails')).toHaveLength(1)
    expect(cells.filter(c => c.art.key === 'glow')).toHaveLength(night ? 1 : 0)
  })

  it('rotates orchard crowns without baking another tree or rotating the ground twice', () => {
    const tree = lot('orchard', 'fruit-tree')
    const turned = { ...tree, finish: 1 }
    expect(planMeadowAtlas([tree, turned], false).page.cells).toHaveLength(1)
    expect(snapshot(mesh(tree), 0)).not.toEqual(snapshot(mesh(turned), 0))
  })

  it('projects tall firs farther than birches and reverses smoothly across the camera centre', () => {
    const fir = mesh(lot('dark-forest', 'pine'))
    const birch = mesh(lot('forest', 'birch'))
    function shift(tree: MeadowGeometry, camera: number) {
      tree.project(camera, 0, 0)
      return ((tree.vertices[0] ?? NaN) + (tree.vertices[12] ?? NaN)) / 2
    }
    expect(shift(fir, 0)).toBeCloseTo(0)
    expect(shift(fir, -200)).toBeGreaterThan(shift(birch, -200))
    expect(shift(fir, 200)).toBeCloseTo(-shift(fir, -200))
  })

  it('keeps the barn still while its sails turn and draws only the exposed timber faces', () => {
    const barn = mesh(lot('pasture', 'farmstead'))
    const first = snapshot(barn, 0)
    const later = snapshot(barn, 730)
    expect(first).toHaveLength(16)
    expect(first.slice(0, 8)).toEqual(later.slice(0, 8))
    expect(first.slice(8)).not.toEqual(later.slice(8))
    barn.project(200, 200, 0)
    expect(barn.indices).toHaveLength(32)
    expect(snapshot(barn, 0)).toEqual(first)
  })

  it('selects poses by elapsed time and preserves the buffers when a landmark re-enters view', () => {
    const cow = lot('pasture', 'cow')
    const animal = mesh(cow)
    const { vertices, indices } = animal
    animal.project(0, 0, 0)
    const initial = [...indices]
    animal.project(0, 0, 390)
    expect(indices).not.toEqual(initial)
    animal.project(0, 0, 1560)
    expect(indices).toEqual(initial)
    expect(vertices).toBe(animal.vertices)
    expect(indices).toBe(animal.indices)
    expect(snapshot(animal, 1234)).toEqual(snapshot(mesh(cow), 1234))
  })
})
