import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { asTrackId, type RouteKind, type Track, type TrackPoint, type Vector2 } from '@/domain/model'
import { DRIFT_CHECKPOINT_COUNT, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'

export const LOT = { width: 1600, height: 1100, margin: 90 }
export const HALF = 0.5
export const MIN_DRIFT_SECONDS = 10
export const MAX_DRIFT_SECONDS = 300

export interface Layout {
  readonly routeKind: RouteKind
  readonly points: readonly TrackPoint[]
  readonly laps: number
  readonly seconds: number
}

function street(points: readonly Vector2[]): TrackPoint[] {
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

function pathPoints(layout: Layout) {
  const points = street(layout.points)
  const start = points[0]
  return layout.routeKind === 'circuit' && start ? [...points, start] : points
}

export function road(layout: Layout): RoadPath {
  return buildRoadPath(pathPoints(layout), EMPTY_TERRAIN, Infinity, layout.routeKind)
}

// The prototype is flat. Non-neighbouring sections must have separate corridors.
// Evaluate only when the editor changes, never in the race loop.
export function overlaps(path: RoadPath): boolean {
  const width = DRIFT_HALF_WIDTH + DRIFT_HALF_WIDTH
  return path.points.some((a, i) => path.points.some((b, j) => {
    if (j <= i) return false
    const along = b.distance - a.distance
    const separation = path.closed ? Math.min(along, path.totalLength - along) : along
    return separation > width * Math.PI * HALF && distance(a, b) < width
  }))
}

export function distance(a: Vector2, b: Vector2): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

const MIN_SPACING = 95

export function validLayout(layout: Layout): boolean {
  const first = layout.points[0]
  return first !== undefined && layout.points.every((point, i) => {
    if (!insideLot(point)) return false
    const next = layout.points[i + 1] ?? (layout.routeKind === 'circuit' ? first : undefined)
    return !next || distance(point, next) > MIN_SPACING
  })
}

function insideLot({ x, y }: Vector2) {
  return x >= LOT.margin && x <= LOT.width - LOT.margin && y >= LOT.margin && y <= LOT.height - LOT.margin
}

function validDriftSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_DRIFT_SECONDS && value <= MAX_DRIFT_SECONDS
}

function readDriftPoint(raw: unknown): Vector2 {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !('x' in raw) || !('y' in raw)) {
    throw new TypeError('Invalid drift coordinates')
  }
  const { x, y } = raw
  if (typeof x !== 'number' || typeof y !== 'number') throw new TypeError('Invalid drift coordinates')
  return { x, y }
}

function readDriftPoints(raw: unknown, routeKind: RouteKind): readonly TrackPoint[] {
  const preset = routeKind === 'circuit' ? circuit : sprint
  if (!Array.isArray(raw) || raw.length !== preset.points.length) throw new RangeError('Invalid drift point count')
  return street(Array.from(raw, readDriftPoint))
}

/** Rebuild flat street controls from coordinates supplied by the editor or storage. */
export function normalizeDriftLayout(raw: unknown): Layout {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new TypeError('Invalid drift layout')
  const { routeKind, laps, seconds, points } = raw as Record<string, unknown>
  if (routeKind !== 'point-to-point' && routeKind !== 'circuit') throw new TypeError('Invalid drift route')
  if (!isRaceLapCount(laps) || (routeKind === 'point-to-point' && laps !== 1)) throw new RangeError('Invalid drift lap count')
  if (!validDriftSeconds(seconds)) throw new RangeError('Invalid drift time limit')
  const clean = { routeKind, laps, seconds, points: readDriftPoints(points, routeKind) } satisfies Layout
  if (!validLayout(clean)) throw new RangeError('Invalid drift point placement')
  if (overlaps(road(clean))) throw new RangeError('Drift sections overlap')
  return clean
}

const PREVIEW_VERSION = 8
const DRIFT_CHECKPOINTS = Array.from({ length: DRIFT_CHECKPOINT_COUNT }, (_, i) => (i + 1) / (DRIFT_CHECKPOINT_COUNT + 1))

/** Create a temporary test-drive track from the course coordinates and route. */
export function driftTrack(layout: Layout): Track {
  const clean = normalizeDriftLayout(layout)
  const { routeKind } = clean
  const id = asTrackId(`drift-${routeKind}`)
  return {
    id, name: 'Drift', version: PREVIEW_VERSION, createdAt: 0, updatedAt: 0, raceRevision: 1,
    origin: 'seeded', routeKind, lighting: 'day', environmentId: 'cityscape',
    points: pathPoints(clean).map((point, index) => ({ ...point, id: `${id}-${index}` })),
    start: { ratio: 0, reversed: false }, recoveryCheckpoints: DRIFT_CHECKPOINTS,
    trees: [], terrain: EMPTY_TERRAIN,
  }
}
