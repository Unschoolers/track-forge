import { describe, expect, it } from 'vitest'
import type {
  TerrainMaterial,
  TerrainSurface,
} from '@/domain/terrain/terrainSurface'
import type { Vector2 } from '@/domain/model'
import { clamp } from '@/domain/geometry/math'
import { projectSunShadowOntoTerrain, terrainRoadShadow, terrainRoadShadowAlpha, WORLD_LIGHTING } from '@/phaser/rendering/lighting'

function terrainSurface(
  heightAt: (position: Vector2) => number,
  materialAt: (position: Vector2) => TerrainMaterial = () => 'grass',
): TerrainSurface {
  return {
    contours: [],
    heightSampleAt: (position) => ({
      height: heightAt(position),
      gradient: { x: 0, y: 0 },
    }),
    heightAt,
    materialAt,
    gradeAt: () => 0,
  }
}

function expectSelfConsistentProjection(
  surface: TerrainSurface,
  start: Vector2,
  absoluteHeight: number,
): void {
  const projection = projectSunShadowOntoTerrain(
    start,
    absoluteHeight,
    surface,
  )

  expect(projection.terrainHeight).toBeCloseTo(
    surface.heightAt(projection.point),
    5,
  )
  expect(projection.material).toBe(surface.materialAt(projection.point))
  expect(projection.clearance + projection.terrainHeight).toBeCloseTo(
    absoluteHeight,
    4,
  )
}

describe('terrain receiving shadow projection', () => {
  it('converges from ground toward an increasing slope', () => {
    const surface = terrainSurface(({ x }) => clamp(x * 0.5, 0, 24))

    expectSelfConsistentProjection(surface, { x: -20, y: 0 }, 24)
  })

  it('converges from a slope toward its plateau', () => {
    const surface = terrainSurface(({ x }) =>
      clamp(8 + x * 0.5, 0, 24),
    )

    expectSelfConsistentProjection(surface, { x: 0, y: 0 }, 48)
  })

  it('converges across the reverse plateau-to-slope transition', () => {
    const surface = terrainSurface(({ x }) =>
      clamp(24 - x * 0.2, 0, 24),
    )

    expectSelfConsistentProjection(surface, { x: 0, y: 0 }, 48)
  })
})

describe('fixed terrain shadow on road receivers', () => {
  const direction = WORLD_LIGHTING.sunShadowDirection
  const receiver = { x: 0, y: 0 }
  const along = (position: Vector2) => position.x * direction.x + position.y * direction.y

  it('only casts from a higher sunward blocker, and leaves flat roads untouched', () => {
    const hill = terrainSurface(position => along(position) < -8 ? 24 : 0)
    const opposite = terrainSurface(position => along(position) > 8 ? 24 : 0)
    expect(terrainRoadShadow(hill, receiver, 0)).toBeGreaterThan(0)
    expect(terrainRoadShadow(opposite, receiver, 0)).toBe(0)
    expect(terrainRoadShadow(terrainSurface(() => 0), receiver, 0)).toBe(0)
    expect(terrainRoadShadow(hill, receiver, 24)).toBe(0)
  })

  it('supports second-level blockers and reduces shadow exposure at night', () => {
    const hill = terrainSurface(position => along(position) < -8 ? 48 : 24)
    const amount = terrainRoadShadow(hill, receiver, 24)
    expect(amount).toBeGreaterThan(0)
    expect(terrainRoadShadowAlpha(amount, true)).toBeGreaterThan(0)
    expect(terrainRoadShadowAlpha(amount, true)).toBeLessThan(terrainRoadShadowAlpha(amount, false))
  })

  it('bounds geometry sampling and skips receivers at the highest plateau', () => {
    let samples = 0
    const surface = terrainSurface(() => { samples++; return 0 })
    terrainRoadShadow(surface, receiver, 0)
    expect(samples).toBeLessThanOrEqual(12)
    terrainRoadShadow(surface, receiver, 48)
    expect(samples).toBe(12)
  })
})
