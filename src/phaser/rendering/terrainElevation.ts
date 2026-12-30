import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { WORLD_ELEVATION } from '@/domain/config'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import type { SurfaceWeathering } from '@/domain/race/weather'
import { zoneRoadLookup, ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'

const STEP = WORLD_ELEVATION.cellSize
const HALF = .5
const HALF_CELL = STEP * HALF
const FLAT = 100
const OUTER = STEP + HALF_CELL
const SAMPLES = 4
const SHOULDER_FADE = 6
const SINGLE_GRADE = WORLD_ELEVATION.levelHeight / WORLD_ELEVATION.roadSlopeRun
export interface TerrainRates {
  readonly level1: number
  readonly level2: number
}
export const TERRAIN_RATES: TerrainRates = { level1: 108, level2: 118 }
const FOCAL_DISTANCE = 400
const GUARD = STEP + STEP

// Small secondary offsets (leaf tips and flights) keep their own screen budget.
export function terrainParallax(halfWidth: number, halfHeight: number): number {
  return 1 / Math.max(FOCAL_DISTANCE, Math.hypot(halfWidth, halfHeight) + GUARD)
}

// The anchor and the atlas mesh use the same two triangles in each cell.
// Keep the barycentric weights constant, even while turning or zooming.
class Corner {
  constructor(readonly x: number, readonly y: number, readonly lift: number) {}
}

export class ElevationAnchor {
  x: number
  y: number
  private readonly lift = 0
  private readonly offsetX = 0
  private readonly offsetY = 0

  constructor(
    private readonly originX: number,
    private readonly originY: number, corners: readonly Corner[],
  ) {
    this.x = originX
    this.y = originY
    // Fold the three weighted corners into a single affine projection.
    // On a slope their unequal heights also contribute a fixed offset.
    for (const corner of corners) {
      this.lift += corner.lift
      this.offsetX += (corner.x - originX) * corner.lift
      this.offsetY += (corner.y - originY) * corner.lift
    }
  }

  get raised(): boolean { return this.lift > 0 }

  project(centerX: number, centerY: number): void {
    this.x = this.originX + (this.originX - centerX) * this.lift + this.offsetX
    this.y = this.originY + (this.originY - centerY) * this.lift + this.offsetY
  }
}

// Both passes sample the same world grid across tile and texture boundaries.
function cachedGrid(sample: (x: number, y: number) => number) {
  const rows = new Map<number, Map<number, number>>()
  return (x: number, y: number) => {
    let row = rows.get(y)
    if (!row) {
      row = new Map()
      rows.set(y, row)
    }
    const cached = row.get(x)
    if (cached !== undefined) return cached
    const value = sample(x, y)
    row.set(x, value)
    return value
  }
}

/** Cache the immutable surface samples for this race. World-aligned sampling
 * gives adjacent pages the same edge regardless of their texture resolution. */
export class TerrainElevation {
  private readonly first: number
  private readonly second: number
  private readonly road
  centerX = 0
  centerY = 0

  constructor(private readonly path: RoadPath, rates: TerrainRates = TERRAIN_RATES) {
    this.first = (rates.level1 - FLAT) / FLAT
    this.second = (rates.level2 - FLAT) / FLAT
    this.road = zoneRoadLookup(path)
  }

  setView(view: GroundViewport): void {
    this.centerX = view.centerX
    this.centerY = view.centerY
  }

  // Cover is queried around the car, which may be far from the view centre.
  // A displaced root lies between its receiver and the camera, up to one cell
  // of interpolation at the boundary.
  coverPadding(point: { x: number; y: number }): number {
    const d = Math.max(Math.abs(point.x - this.centerX), Math.abs(point.y - this.centerY))
    return (d + STEP) * this.second
  }

  private readonly sample = cachedGrid((x, y) => {
    const surface = this.path.terrainSurface
    const point = { x, y }
    const height = surface.heightAt(point) / WORLD_ELEVATION.levelHeight
    if (!height) return 0
    const room = this.road(point).distance - ZONE_ROAD_CLEARANCE
    if (room <= 0) return 0
    // A direct cut can be too narrow for the driving slope to reach its
    // summit. Both grades are present, so its visible top is still Level 2.
    const rate = height > 1 || surface.gradeAt(point, 'road') > SINGLE_GRADE ? this.second : this.first
    return rate * Math.min(1, room / SHOULDER_FADE)
  })

  // A separable four-cell average caps the step on a receding edge at a
  // quarter of its gain and leaves flat plateaus at their exact target.
  private readonly band = cachedGrid((x, y) => {
    const inner = this.sample(x - HALF_CELL, y) + this.sample(x + HALF_CELL, y)
    const outer = this.sample(x - OUTER, y) + this.sample(x + OUTER, y)
    return (inner + outer) / SAMPLES
  })

  vertex(x: number, y: number): number {
    const inner = this.band(x, y - HALF_CELL) + this.band(x, y + HALF_CELL)
    const outer = this.band(x, y - OUTER) + this.band(x, y + OUTER)
    return Math.fround((inner + outer) / SAMPLES)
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

export function terrainElevation(path: RoadPath, surface: SurfaceWeathering, motion: boolean, rates?: TerrainRates) {
  if (!motion || surface === 'snow') return
  if (path.terrainSurface.contours.some(contour => contour.kind === 'hill')) return new TerrainElevation(path, rates)
}
