import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { RoadPath, RoadPathPoint } from './roadPathTypes'

export type TurnSignKind = 'curve' | 'corner' | 'hairpin' | 'chicane'
export interface RoadsideTurnSign {
  readonly position: Vector2
  readonly tangent: Vector2
  readonly direction: 'left' | 'right'
  readonly kind: TurnSignKind
}

export const TURN_SIGN_HALF_SIZE = 20
// The entire rotated board (including its outline and shadow) must fit.
export const TURN_SIGN_RADIUS = 32
const ROAD_CLEARANCE = ROAD_GEOMETRY.edgeWidth / 2 + TURN_SIGN_RADIUS + 4
const BUCKET_SIZE = 96
const MIN_TURN = Math.PI / 6
const CURVATURE_NOISE = Math.PI / 360
const TANGENT_SPAN = 3
const APPROACH_SAMPLES = [16, 12, 8, 4] as const
const VERGE_OFFSETS = [ROAD_CLEARANCE + 5, ROAD_CLEARANCE + 28, ROAD_CLEARANCE + 52] as const

interface TurnRun {
  readonly start: number
  readonly end: number
  readonly angle: number
}

function requiredAt<T>(values: readonly T[], index: number): T {
  const value = values[index]
  if (value === undefined) throw new Error('Missing roadside turn sign sample.')
  return value
}

function sample(points: readonly RoadPathPoint[], index: number, closed: boolean): RoadPathPoint {
  const count = points.length
  return requiredAt(points, closed ? ((index % count) + count) % count : Math.max(0, Math.min(count - 1, index)))
}

function tangent(points: readonly RoadPathPoint[], index: number, closed: boolean): Vector2 {
  const a = sample(points, index - TANGENT_SPAN, closed)
  const b = sample(points, index + TANGENT_SPAN, closed)
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  return length > 0.001 ? { x: (b.x - a.x) / length, y: (b.y - a.y) / length } : { x: 0, y: 0 }
}

function headingChanges(points: readonly RoadPathPoint[], closed: boolean): number[] {
  const headings = points.map((_, index) => tangent(points, index, closed))
  return headings.map((b, index) => {
    if (!closed && index === 0) return 0
    const a = requiredAt(headings, (index + headings.length - 1) % headings.length)
    const angle = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y)
    return Math.abs(angle) >= CURVATURE_NOISE ? angle : 0
  })
}

function detectRuns(changes: readonly number[], closed: boolean): TurnRun[] {
  // Start at a direction boundary so a bend crossing the circuit seam is
  // grouped once, not split into two misleading signs.
  const boundary = closed ? changes.findIndex((angle, index) =>
    Math.sign(angle) !== Math.sign(requiredAt(changes, (index + changes.length - 1) % changes.length))) : 0
  const start = Math.max(0, boundary)
  const result: TurnRun[] = []
  let run: TurnRun | undefined
  for (let offset = 0; offset < changes.length; offset++) {
    const index = start + offset
    const angle = requiredAt(changes, index % changes.length)
    if (run && Math.sign(run.angle) !== Math.sign(angle)) {
      if (Math.abs(run.angle) >= MIN_TURN) result.push(run)
      run = undefined
    }
    if (angle !== 0) run = run ? { ...run, end: index, angle: run.angle + angle } : { start: index, end: index, angle }
  }
  if (run && Math.abs(run.angle) >= MIN_TURN) result.push(run)
  return result
}

function turnKind(angle: number): TurnSignKind {
  const magnitude = Math.abs(angle)
  if (magnitude >= Math.PI * 0.8) return 'hairpin'
  return magnitude >= Math.PI / 3 ? 'corner' : 'curve'
}

function bucketKey(x: number, y: number): string {
  return `${x},${y}`
}

/** Sample spacing is at most six world units. The extra four units of
 * clearance cover the gap between samples, including other road branches. */
function roadClearance(points: readonly RoadPathPoint[]): (position: Vector2) => boolean {
  const buckets = new Map<string, RoadPathPoint[]>()
  for (const point of points) {
    const key = bucketKey(Math.floor(point.x / BUCKET_SIZE), Math.floor(point.y / BUCKET_SIZE))
    const bucket = buckets.get(key)
    if (bucket) bucket.push(point)
    else buckets.set(key, [point])
  }
  return position => {
    const x = Math.floor(position.x / BUCKET_SIZE), y = Math.floor(position.y / BUCKET_SIZE)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = buckets.get(bucketKey(x + dx, y + dy))
        if (bucket?.some(point => Math.hypot(point.x - position.x, point.y - position.y) < ROAD_CLEARANCE)) return false
      }
    }
    return true
  }
}

function dryGround(path: RoadPath, position: Vector2): boolean {
  const terrain = path.terrainSurface
  if (terrain.materialAt(position) === 'water' || terrain.heightAt(position) > 2) return false
  for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 4) {
    const edge = { x: position.x + Math.cos(angle) * TURN_SIGN_RADIUS, y: position.y + Math.sin(angle) * TURN_SIGN_RADIUS }
    if (terrain.materialAt(edge) === 'water' || terrain.heightAt(edge) > 2) return false
  }
  return true
}

interface PlacementContext {
  readonly path: RoadPath
  readonly points: readonly RoadPathPoint[]
  readonly available: (position: Vector2) => boolean
}

/** Try the outside verge first at each distance, then the inside verge. */
function findVergePosition(origin: Vector2, heading: Vector2, side: number, available: PlacementContext['available']): Vector2 | undefined {
  for (const offset of VERGE_OFFSETS) {
    for (const verge of [-side, side]) {
      const position = { x: origin.x - heading.y * offset * verge, y: origin.y + heading.x * offset * verge }
      if (available(position)) return position
    }
  }
  return undefined
}

function placeSign(context: PlacementContext, run: TurnRun, kind: TurnSignKind, previousEnd: number): RoadsideTurnSign | undefined {
  const { path, points, available } = context
  const side = Math.sign(run.angle)
  for (const lead of APPROACH_SAMPLES) {
    const index = run.start - lead
    if (index <= previousEnd || (!path.closed && index < 0)) continue
    if (lead >= points.length) continue
    const origin = sample(points, index, path.closed)
    if (origin.structure !== 'surface') continue
    const heading = tangent(points, index, path.closed)
    if (Math.hypot(heading.x, heading.y) < 0.5) continue
    const position = findVergePosition(origin, heading, side, available)
    if (position) return { position, tangent: heading, direction: side > 0 ? 'right' : 'left', kind }
  }
  return undefined
}

/** Derived presentation only: no edits, collisions, replay or physics changes. */
export function buildRoadsideTurnSigns(
  path: RoadPath,
  reversed: boolean,
  isObstructed: (position: Vector2) => boolean = () => false,
): readonly RoadsideTurnSign[] {
  if (path.points.length < TANGENT_SPAN * 2 + 2) return []
  const points = reversed ? [...path.points].reverse() : path.points
  const runs = detectRuns(headingChanges(points, path.closed), path.closed)
  if (!runs.length) return []
  const clearRoad = roadClearance(points)
  const signs: RoadsideTurnSign[] = []
  const available = (position: Vector2): boolean =>
    clearRoad(position) && !isObstructed(position) && dryGround(path, position) &&
    signs.every(sign => Math.hypot(sign.position.x - position.x, sign.position.y - position.y) >= TURN_SIGN_RADIUS * 2)
  const context = { path, points, available }
  for (let i = 0; i < runs.length; i++) {
    const run = requiredAt(runs, i)
    const next = runs[i + 1]
    const chicane = next && next.start - run.end <= 8 && Math.sign(next.angle) !== Math.sign(run.angle) &&
      turnKind(run.angle) !== 'hairpin' && turnKind(next.angle) !== 'hairpin'
    // Do not advertise this bend from before a different, earlier bend.
    const previousEnd = runs[i - 1]?.end ?? (path.closed ? requiredAt(runs, runs.length - 1).end - points.length : -1)
    const sign = placeSign(context, run, chicane ? 'chicane' : turnKind(run.angle), previousEnd)
    if (sign) {
      signs.push(sign)
      if (chicane) i++
    }
  }
  return signs
}
