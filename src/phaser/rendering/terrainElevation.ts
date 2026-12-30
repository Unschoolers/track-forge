import { WORLD_ELEVATION } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { zoneRoadLookup, ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'

const STEP = WORLD_ELEVATION.cellSize
const HALF_CELL = .5
const HALF = STEP * HALF_CELL
const SCALE = { level: 13, corners: 4, fade: 56, shoulder: 48 }
const CAMERA_RADIUS = 122
const RADIUS_SQUARED = CAMERA_RADIUS * CAMERA_RADIUS

export function elevationScale(dx: number, dy: number, lift: number): number {
  return lift / Math.sqrt(dx * dx + dy * dy + RADIUS_SQUARED)
}

// The anchor and the atlas mesh use the same two triangles in each cell.
// Keep the barycentric weights constant, even while turning or zooming.
class Corner {
  constructor(readonly x: number, readonly y: number, readonly lift: number) {}
}

export class ElevationAnchor {
  x: number
  y: number
  readonly raised: boolean

  constructor(private readonly originX: number, private readonly originY: number, private readonly corners: readonly Corner[]) {
    this.x = originX
    this.y = originY
    this.raised = corners.some(corner => corner.lift > 0)
  }

  project(centerX: number, centerY: number): void {
    this.x = this.originX
    this.y = this.originY
    for (let i = 0; i < this.corners.length; i++) {
      const c = this.corners[i]
      if (!c?.lift) continue
      const dx = c.x - centerX, dy = c.y - centerY
      const scale = elevationScale(dx, dy, c.lift)
      this.x += dx * scale
      this.y += dy * scale
    }
  }
}

/** Cache the immutable surface samples for this race. World-aligned sampling
 * gives adjacent pages the same edge regardless of their texture resolution. */
export class TerrainElevation {
  readonly padding = SCALE.level + SCALE.level
  private readonly road
  private readonly rows = new Map<number, Map<number, number>>()
  centerX = 0
  centerY = 0

  constructor(private readonly path: RoadPath) {
    this.road = zoneRoadLookup(path)
  }

  private sample(x: number, y: number): number {
    // Reuse numeric rows for the four probes per corner, including the
    // anchors that enter the overscanned scenery window as the car moves.
    let row = this.rows.get(y)
    if (!row) {
      row = new Map()
      this.rows.set(y, row)
    }
    const cached = row.get(x)
    if (cached !== undefined) return cached
    const point = { x, y }
    const height = this.path.terrainSurface.heightAt(point)
    const clearance = height > 0 ? this.road(point).distance - ZONE_ROAD_CLEARANCE : 0
    const weight = clamp((clearance - SCALE.shoulder) / SCALE.fade, 0, 1)
    const lift = height * SCALE.level / WORLD_ELEVATION.levelHeight * weight
    row.set(x, lift)
    return lift
  }

  // Average the four adjacent cell centres. Even a direct two-level drop
  // then changes by at most half the full displacement per grid step.
  vertex(x: number, y: number): number {
    return (this.sample(x - HALF, y - HALF) + this.sample(x + HALF, y - HALF) +
      this.sample(x - HALF, y + HALF) + this.sample(x + HALF, y + HALF)) / SCALE.corners
  }

  anchor(x: number, y: number): ElevationAnchor {
    const left = Math.floor(x / STEP) * STEP, top = Math.floor(y / STEP) * STEP
    const u = (x - left) / STEP, v = (y - top) / STEP
    const corner = (cx: number, cy: number, weight: number) => new Corner(cx, cy, weight * this.vertex(cx, cy))
    return new ElevationAnchor(x, y, [
      u + v <= 1 ? corner(left, top, 1 - u - v) : corner(left + STEP, top + STEP, u + v - 1),
      corner(left + STEP, top, Math.min(u, 1 - v)),
      corner(left, top + STEP, Math.min(1 - u, v)),
    ])
  }
}

export function terrainElevation(path: RoadPath, surface: SurfaceWeathering, motion: boolean) {
  if (!motion || surface === 'snow') return
  if (path.terrainSurface.contours.some(contour => contour.kind === 'hill')) return new TerrainElevation(path)
}
