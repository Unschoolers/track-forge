import { describe, expect, it } from 'vitest'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { GROUND_TILE_SIZE, GROUND_TILE_VARIANTS } from '@/presentation/environments/groundTexture'
import { meadowTufts } from '@/presentation/environments/meadowUndergrowth'

describe('meadow undergrowth', () => {
  const plans = Array.from({ length: GROUND_TILE_VARIANTS }, (_, variant) => meadowTufts(variant))

  it('varies cluster sizes across the cached tiles and repeats exactly for a given tile', () => {
    expect(new Set(plans.map(plan => JSON.stringify(plan))).size).toBe(GROUND_TILE_VARIANTS)
    expect(new Set(plans.map(plan => plan.length)).size).toBeGreaterThan(1)
    for (const [variant, plan] of plans.entries()) expect(meadowTufts(variant)).toEqual(plan)
    const flowers = plans.flat().filter(patch => patch.flowering).length
    expect(flowers).toBeGreaterThan(0)
    expect(flowers).toBeLessThan(plans.flat().length / 2)
  })

  it('keeps all leaves and their contact shadows inside the tile gutters', () => {
    for (const { x, y, size } of plans.flat()) {
      const reach = size * 2 + 2
      expect(Math.min(x, y) - reach).toBeGreaterThanOrEqual(-GRASS_TILE_PADDING)
      expect(Math.max(x, y) + reach).toBeLessThanOrEqual(GROUND_TILE_SIZE + GRASS_TILE_PADDING)
    }
  })
})
