import type { Vector2 } from '@/domain/model'
import { WORLD_ELEVATION } from '@/domain/config'
import type {
  TerrainMaterial,
  TerrainSurface,
} from '@/domain/terrain/terrainSurface'

export const WORLD_LIGHTING = {
  /** Southeast cast direction from a low, northwestern 9 a.m. sun. */
  sunShadowDirection: { x: 0.783, y: 0.622 },
  shadowLengthPerHeight: 1.55,
  penumbraScale: 1.22,
} as const

/** Signed diffuse-light difference from a flat surface. The light points
 * opposite the cast shadow, with elevation matching its projection length.
 * Geometry only: no camera, texture, or time dependence. */
export function geometrySlopeLight(gradient: Vector2): number {
  const { x, y } = gradient
  if (!Number.isFinite(x) || !Number.isFinite(y)) return 0
  const direction = WORLD_LIGHTING.sunShadowDirection
  const horizontal = WORLD_LIGHTING.shadowLengthPerHeight
  const verticalLight = 1 / Math.hypot(1, horizontal)
  const incidence = Math.max(0, (1 + horizontal * (x * direction.x + y * direction.y)) *
    verticalLight / Math.hypot(1, x, y))
  // Art-directed contrast around the flat baseline, bounded for steep slopes.
  return Math.max(-1, Math.min(1, (incidence - verticalLight) * 2.5))
}

// A restrained ambient lift tracks the terrain under the surface, independent
// of camera height. The same ramp is used on the hillside and its pavement.
export function elevationLight(height: number): number {
  const fraction = (height - WORLD_ELEVATION.baseHeight) / (2 * WORLD_ELEVATION.levelHeight)
  return Math.max(0, Math.min(1, fraction)) * 0.47
}

export function slopeLightOverlay(shade: number, night: boolean): { readonly color: number; readonly alpha: number } {
  const strength = Math.max(-1, Math.min(1, shade))
  return strength >= 0
    ? { color: night ? 0xacc4e2 : 0xffe5bd, alpha: strength * (night ? 0.22 : 0.36) }
    : { color: night ? 0x101b30 : 0x17202a, alpha: -strength * (night ? 0.24 : 0.44) }
}

export function projectSunShadow(
  point: Vector2,
  height: number,
  scale = 1,
): Vector2 {
  const projection =
    Math.max(0, Number.isFinite(height) ? height : 0) *
    WORLD_LIGHTING.shadowLengthPerHeight *
    Math.max(0, Number.isFinite(scale) ? scale : 1)
  return {
    x: point.x + WORLD_LIGHTING.sunShadowDirection.x * projection,
    y: point.y + WORLD_LIGHTING.sunShadowDirection.y * projection,
  }
}

/** Sample the fixed light ray upward from a road receiver. At most twelve
 * height lookups cover the two authored hill levels; cache the result with
 * the ribbon geometry, never perform this march in the driving frame loop.
 * A small bias avoids self-shadowing at the receiver. */
export function terrainRoadShadow(terrain: TerrainSurface, receiver: Vector2, height: number): number {
  const maximumRise = WORLD_ELEVATION.levelHeight * 2 - height
  if (maximumRise <= 0 || !Number.isFinite(maximumRise)) return 0
  const step = 4
  const direction = WORLD_LIGHTING.sunShadowDirection
  let occlusion = 0
  for (let rise = step; rise <= maximumRise; rise += step) {
    const distance = rise * WORLD_LIGHTING.shadowLengthPerHeight
    const blocker = terrain.heightAt({
      x: receiver.x - direction.x * distance,
      y: receiver.y - direction.y * distance,
    })
    occlusion = Math.max(occlusion, blocker - height - rise)
  }
  return Math.min(1, Math.max(0, (occlusion - 0.5) / 6))
}

export function terrainRoadShadowAlpha(amount: number, night: boolean): number {
  return Math.max(0, Math.min(1, amount)) * (night ? 0.14 : 0.30)
}

export interface TerrainShadowProjection {
  readonly point: Vector2
  readonly terrainHeight: number
  readonly material: TerrainMaterial
  readonly clearance: number
}

export type TrackShadowMode = 'terrain' | 'local-ground'

/** Fast projection onto the ground height sampled at the source. */
export function projectSunShadowOntoLocalGround(
  point: Vector2,
  absoluteHeight: number,
  terrainHeight: number,
  scale = 1,
): Omit<TerrainShadowProjection, 'material'> {
  const clearance = Math.max(0, absoluteHeight - terrainHeight)
  return {
    point: projectSunShadow(point, clearance, scale),
    terrainHeight,
    clearance,
  }
}

/**
 * Intersects the descending sun ray with compiled terrain. A bounded march
 * finds the first receiving bracket, then deterministic bisection converges
 * across both increasing and decreasing terrain transitions.
 */
export function projectSunShadowOntoTerrain(
  point: Vector2,
  absoluteHeight: number,
  terrain: TerrainSurface,
  scale = 1,
): TerrainShadowProjection {
  const height = Number.isFinite(absoluteHeight)
    ? Math.max(WORLD_ELEVATION.baseHeight, absoluteHeight)
    : WORLD_ELEVATION.baseHeight
  const maximumClearance = height - WORLD_ELEVATION.baseHeight
  const at = (clearance: number): {
    readonly point: Vector2
    readonly terrainHeight: number
    readonly gap: number
  } => {
    const projected = projectSunShadow(point, clearance, scale)
    const terrainHeight = terrain.heightAt(projected)
    return {
      point: projected,
      terrainHeight,
      gap: height - clearance - terrainHeight,
    }
  }
  const source = at(0)
  if (source.gap <= 0 || maximumClearance <= 0) {
    return {
      point: source.point,
      terrainHeight: source.terrainHeight,
      material: terrain.materialAt(source.point),
      clearance: 0,
    }
  }

  const marchSteps = 32
  let lower = 0
  let upper = maximumClearance
  let bracketed = false
  for (let step = 1; step <= marchSteps; step += 1) {
    const candidate = (maximumClearance * step) / marchSteps
    if (at(candidate).gap <= 0) {
      upper = candidate
      bracketed = true
      break
    }
    lower = candidate
  }
  if (!bracketed) upper = maximumClearance

  const bisectionSteps = 24
  for (let step = 0; step < bisectionSteps; step += 1) {
    const middle = (lower + upper) / 2
    if (at(middle).gap > 0) lower = middle
    else upper = middle
  }
  const clearance = (lower + upper) / 2
  const receiver = at(clearance)
  return {
    point: receiver.point,
    terrainHeight: receiver.terrainHeight,
    material: terrain.materialAt(receiver.point),
    clearance,
  }
}
