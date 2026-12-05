import type { Vector2 } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'

// One world-space basin definition for both the GPU material and wheel contact.
const BASIN = { base: .52, wave: .28, cross: .20, x: .021, y: .035, crossY: .041, crossX: .017, low: .52, high: .67 } as const
export const puddleBasinGLSL = `float basin = ${BASIN.base} + ${BASIN.wave} * sin(world.x * ${BASIN.x} + sin(world.y * ${BASIN.y}))
    + ${BASIN.cross.toFixed(2)} * cos(world.y * ${BASIN.crossY} - world.x * ${BASIN.crossX});
  float pool = smoothstep(.42, .64, basin);
  float puddle = smoothstep(${BASIN.low}, ${BASIN.high}, basin);`

export function puddleCoverage({ x, y }: Vector2): number {
  const basin = BASIN.base + BASIN.wave * Math.sin(x * BASIN.x + Math.sin(y * BASIN.y))
    + BASIN.cross * Math.cos(y * BASIN.crossY - x * BASIN.crossX)
  const t = Math.max(0, Math.min(1, (basin - BASIN.low) / (BASIN.high - BASIN.low)))
  return t * t * (3 - 2 * t)
}

type SprayVehicle = Pick<RaceVehicle, 'x' | 'y' | 'angle' | 'speed' | 'grounded' | 'currentSurface' | 'structureRunId' | 'pathIndex' | 'finishedAt'>
export interface MaterialWheel extends Vector2 {
  readonly index: number
  readonly side: -1 | 1
  readonly coverage: number
}

function inTriangle(p: Vector2, a: Vector2, b: Vector2, c: Vector2): boolean {
  const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  if (Math.abs(area) < .0001) return false
  const cross = (u: Vector2, v: Vector2) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x)
  const ab = cross(a, b), bc = cross(b, c), ca = cross(c, a)
  return (ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0)
}

function inRoadQuad(point: Vector2, quad: RoadRibbonQuad): boolean {
  if (quad.from.structure !== 'surface' || quad.to.structure !== 'surface') return false
  const [a, b, c, d] = quad.road
  return inTriangle(point, a, b, c) || inTriangle(point, a, c, d)
}

/** Uses the canonical asphalt quads, examining only the short route window
 * around the vehicle's existing contact index. */
export interface WheelMaterial {
  readonly coverage: (point: Vector2) => number
  readonly acceptsSurface: (surface: SprayVehicle['currentSurface']) => boolean
  readonly threshold: number
}

const PUDDLE_MATERIAL: WheelMaterial = { coverage: puddleCoverage, acceptsSurface: surface => surface === 'street', threshold: .35 }

export class SurfaceContact {
  private readonly quads: readonly RoadRibbonQuad[]
  constructor(private readonly geometry: TrackGeometry, private readonly material: WheelMaterial) {
    this.quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
  }

  private onMaterialRoad(point: Vector2, pathIndex: number): boolean {
    const count = this.quads.length
    if (!count) return false
    for (let offset = -4; offset <= 4; offset++) {
      const raw = Math.round(pathIndex) + offset
      const index = this.geometry.path.closed ? ((raw % count) + count) % count : raw
      const quad = this.quads[index]
      if (quad && this.material.acceptsSurface(quad.surface) && inRoadQuad(point, quad)) return true
    }
    return false
  }

  wheels(vehicle: SprayVehicle): readonly MaterialWheel[] {
    if (!vehicle.grounded || !this.material.acceptsSurface(vehicle.currentSurface) || vehicle.structureRunId !== null ||
        vehicle.finishedAt !== null || vehicle.speed < 35) return []
    const c = Math.cos(vehicle.angle), s = Math.sin(vehicle.angle)
    const result: MaterialWheel[] = []
    let index = 0
    for (const axle of [10, -10]) for (const side of [-1, 1] as const) {
      const point = { x: vehicle.x + c * axle - s * side * 7, y: vehicle.y + s * axle + c * side * 7 }
      const coverage = this.material.coverage(point)
      if (coverage > this.material.threshold && this.onMaterialRoad(point, vehicle.pathIndex)) result.push({ ...point, index, side, coverage })
      index++
    }
    return result
  }
}

/** Existing rain contact uses the shared geometry and wheel policy. */
export class PuddleContact extends SurfaceContact {
  constructor(geometry: TrackGeometry) { super(geometry, PUDDLE_MATERIAL) }
}
