import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { asTrackId, type RouteKind, type Track, type TrackPoint, type Vector2 } from '@/domain/model'
import { DEFAULT_DRIFT_ENVIRONMENT, driftAppearance, normalizeDriftAppearance, type DriftAppearance } from '@/domain/race/driftAppearance'
import { DRIFT_CHECKPOINT_COUNT, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS } from '@/domain/race/driftRules'
import { CrossingWorkLimitError } from '@/domain/track/crossings'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { MAX_ROAD_CONTROL_LENGTH, roadControlLength } from '@/domain/track/roadLength'

// Legacy preview dimensions and QA framing.
export const LOT = { width: 1600, height: 1100, margin: 90 }
export const HALF = 0.5
export { MAX_DRIFT_SECONDS, MIN_DRIFT_SECONDS } from '@/domain/race/driftRules'
export const MIN_DRIFT_POINTS = 2
const MAX_DRIFT_COORDINATE = 10_000_000
const MAX_DRIFT_CROSSING_PAIR_CHECKS = 100_000

export interface Layout extends DriftAppearance {
  readonly routeKind: RouteKind
  readonly points: readonly TrackPoint[]
  readonly laps: number
  readonly seconds: number
}

export function street(points: readonly Vector2[]): TrackPoint[] {
  return points.map(({ x, y }) => ({ x, y, surface: 'street', curve: 'smooth', tension: 0.5 }))
}

export const sprint: Layout = {
  routeKind: 'point-to-point',
  points: street([
    { x: 140, y: 960 },
    { x: 390, y: 960 },
    { x: 565, y: 885 },
    { x: 680, y: 695 },
    { x: 850, y: 630 },
    { x: 1020, y: 716 },
    { x: 1190, y: 750 },
    { x: 1380, y: 664 },
    { x: 1470, y: 495 },
    { x: 1446, y: 310 },
    { x: 1318, y: 179 },
    { x: 1167, y: 158 },
    { x: 1000, y: 158 },
  ]),
  laps: 1, seconds: 25,
}

export const circuit: Layout = {
  routeKind: 'circuit',
  points: street([
    { x: 655, y: 860 },
    { x: 902, y: 860 },
    { x: 1056, y: 820 },
    { x: 1169, y: 710 },
    { x: 1210, y: 560 },
    { x: 1169, y: 410 },
    { x: 1056, y: 300 },
    { x: 902, y: 260 },
    { x: 655, y: 260 },
    { x: 408, y: 260 },
    { x: 254, y: 300 },
    { x: 141, y: 410 },
    { x: 100, y: 560 },
    { x: 141, y: 710 },
    { x: 254, y: 820 },
    { x: 408, y: 860 },
  ]),
  laps: 2, seconds: 45,
}

type DriftRoad = Pick<Layout, 'routeKind' | 'points'>

function closeCircuit({ points, routeKind }: DriftRoad): readonly TrackPoint[] {
  const start = points[0]
  return routeKind === 'circuit' && start ? [...points, start] : points
}

function pathPoints(layout: Layout): readonly TrackPoint[] {
  return closeCircuit({ routeKind: layout.routeKind, points: street(layout.points) })
}

export function driftRoadWithinLengthLimit(layout: DriftRoad): boolean {
  return roadControlLength({ routeKind: layout.routeKind, points: closeCircuit(layout) }) <= MAX_ROAD_CONTROL_LENGTH
}

export function road(layout: Layout): RoadPath {
  if (!layout.points.every(isDriftPosition)) throw new RangeError('Invalid drift coordinates')
  if (!driftRoadWithinLengthLimit(layout)) throw new RangeError('Drift course is too long')
  try {
    return buildRoadPath(pathPoints(layout), EMPTY_TERRAIN, MAX_DRIFT_CROSSING_PAIR_CHECKS, layout.routeKind)
  } catch (error) {
    if (error instanceof CrossingWorkLimitError) throw new RangeError('Drift sections overlap', { cause: error })
    throw error
  }
}

const CORRIDOR_WIDTH = DRIFT_HALF_WIDTH + DRIFT_HALF_WIDTH
const HALF_TURN = CORRIDOR_WIDTH * Math.PI * HALF

// The prototype is flat. Non-neighbouring sections must have separate corridors.
// Evaluate only when the editor changes, never in the race loop.
export function overlaps(path: RoadPath): boolean {
  // A shorter loop cannot fit the inside row of cones, and no pair of
  // samples would ever be far enough apart for the separation test below.
  if (path.closed && path.totalLength <= HALF_TURN + HALF_TURN) return true
  const width = CORRIDOR_WIDTH
  const cells = new Map<string, number[]>()
  for (const [index, point] of path.points.entries()) {
    const key = overlapCellKey(Math.floor(point.x / width), Math.floor(point.y / width))
    const bucket = cells.get(key)
    if (bucket) bucket.push(index)
    else cells.set(key, [index])
  }
  return path.points.some((point, index) => {
    const x = Math.floor(point.x / width)
    const y = Math.floor(point.y / width)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = cells.get(overlapCellKey(x + dx, y + dy))
        if (bucket?.some(candidate => candidate > index && separatedOverlap(path, point, candidate, width))) return true
      }
    }
    return false
  })
}

function overlapCellKey(x: number, y: number): string {
  return `${x}:${y}`
}

function separatedOverlap(path: RoadPath, point: RoadPath['points'][number], index: number, width: number): boolean {
  const candidate = path.points[index]
  if (!candidate) return false
  const along = candidate.distance - point.distance
  const separation = path.closed ? Math.min(along, path.totalLength - along) : along
  return separation > HALF_TURN && distance(point, candidate) < width
}

export function distance(a: Vector2, b: Vector2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

const MIN_SPRINT_GATE_DISTANCE = 95

export function validLayout(layout: Layout): boolean {
  const first = layout.points[0]
  const last = layout.points.at(-1)
  if (!first || !last) return false
  if (layout.routeKind === 'point-to-point' && distance(first, last) <= MIN_SPRINT_GATE_DISTANCE) return false
  return layout.points.every((point, i) => {
    const next = layout.points[i + 1] ?? first
    return isDriftPosition(point) && (point.x !== next.x || point.y !== next.y)
  })
}

export function isDriftPosition({ x, y }: Vector2): boolean {
  return Math.abs(x) <= MAX_DRIFT_COORDINATE && Math.abs(y) <= MAX_DRIFT_COORDINATE
}

// Reject repeated strokes before building a potentially huge sampled road.
// Two controls in the same half-width square are less than a lane apart.
// Dense controls make an index gap unreliable. Measure travel around the
// control polygon, including the closing edge for the shorter way around.
function retracesLane(layout: Layout): boolean {
  const { points, routeKind } = layout
  const loop = routeKind === 'circuit' ? roadControlLength({ routeKind, points: closeCircuit(layout) }) : undefined
  const firstVisit = new Map<string, number>()
  let travelled = 0
  for (const [i, point] of points.entries()) {
    const previous = points[i - 1]
    if (previous) travelled += distance(previous, point)
    const cell = overlapCellKey(Math.floor(point.x / DRIFT_HALF_WIDTH), Math.floor(point.y / DRIFT_HALF_WIDTH))
    const first = firstVisit.get(cell)
    if (first === undefined) {
      firstVisit.set(cell, travelled)
      continue
    }
    const gap = travelled - first
    const separation = loop === undefined ? gap : Math.min(gap, loop - gap)
    if (separation > HALF_TURN) return true
  }
  return false
}

function validDriftSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_DRIFT_SECONDS && value <= MAX_DRIFT_SECONDS
}

function driftRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readDriftPoint(raw: unknown): Vector2 {
  if (!driftRecord(raw)) throw new TypeError('Invalid drift coordinates')
  const { x, y } = raw
  if (typeof x !== 'number' || typeof y !== 'number') throw new TypeError('Invalid drift coordinates')
  return { x, y }
}

function readDriftPoints(raw: unknown, routeKind: RouteKind): readonly TrackPoint[] {
  const minimum = routeKind === 'circuit' ? MIN_DRIFT_POINTS + 1 : MIN_DRIFT_POINTS
  if (!Array.isArray(raw) || raw.length < minimum) throw new RangeError('Invalid drift point count')
  return street(Array.from(raw, readDriftPoint))
}

function normalizeGeometryRecord(raw: Record<string, unknown>): Layout {
  const { routeKind, laps, seconds, points } = raw
  if (routeKind !== 'point-to-point' && routeKind !== 'circuit') throw new TypeError('Invalid drift route')
  if (!isRaceLapCount(laps) || (routeKind === 'point-to-point' && laps !== 1)) throw new RangeError('Invalid drift lap count')
  if (!validDriftSeconds(seconds)) throw new RangeError('Invalid drift time limit')
  const clean = { routeKind, laps, seconds, points: readDriftPoints(points, routeKind) } satisfies Layout
  if (!validLayout(clean)) throw new RangeError('Invalid drift point placement')
  if (retracesLane(clean) || overlaps(road(clean))) throw new RangeError('Drift sections overlap')
  return clean
}

/** Rebuild flat street controls without loading presentation data. */
export function normalizeDriftGeometry(raw: unknown): Layout {
  if (!driftRecord(raw)) throw new TypeError('Invalid drift layout')
  return normalizeGeometryRecord(raw)
}

/** Rebuild flat street controls and validate appearance supplied by the editor or storage. */
export function normalizeDriftLayout(raw: unknown): Layout {
  if (!driftRecord(raw)) throw new TypeError('Invalid drift layout')
  return { ...normalizeGeometryRecord(raw), ...normalizeDriftAppearance(raw) }
}

const PREVIEW_VERSION = 8
const DRIFT_CHECKPOINTS = Array.from({ length: DRIFT_CHECKPOINT_COUNT }, (_, i) => (i + 1) / (DRIFT_CHECKPOINT_COUNT + 1))

/** Create a temporary test-drive track from the course coordinates and route. */
export function driftTrack(layout: Layout): Track {
  const clean = normalizeDriftLayout(layout)
  return driftDraftTrack({ ...clean, points: pathPoints(clean) }, 'Drift')
}

/** The editor accepts incomplete drafts. Only driftTrack validates and closes a playable lap. */
export function driftDraftTrack(layout: Layout, name: string): Track {
  const { routeKind, points } = layout
  const id = asTrackId(`drift-${routeKind}`)
  const appearance = driftAppearance(layout)
  return {
    id, name, version: PREVIEW_VERSION, createdAt: 0, updatedAt: 0, raceRevision: 1,
    origin: 'seeded', routeKind, lighting: 'day', ...appearance,
    environmentId: appearance.environmentId ?? DEFAULT_DRIFT_ENVIRONMENT,
    points: points.map((point, index) => ({ ...point, id: `${id}-${index}` })),
    start: { ratio: 0, reversed: false }, recoveryCheckpoints: DRIFT_CHECKPOINTS,
    trees: appearance.trees ?? [], terrain: EMPTY_TERRAIN,
  }
}
