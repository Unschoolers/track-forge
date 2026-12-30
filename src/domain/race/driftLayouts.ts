import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { asTrackId, type Track, type TrackPoint, type Vector2 } from '@/domain/model'
import { DRIFT_CHECKPOINT_COUNT, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'

export const LOT = { width: 1600, height: 1100, margin: 90 }
export const HALF = 0.5

export interface Layout {
  readonly points: readonly TrackPoint[]
  readonly laps: number
  readonly seconds: number
}

function street(points: readonly Vector2[]): TrackPoint[] {
  return points.map(({ x, y }) => ({ x, y, surface: 'street', curve: 'smooth', tension: 0.5 }))
}

export const sprint: Layout = {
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
  const start = layout.points[0]
  return layout.laps > 1 && start ? [...layout.points, start] : layout.points
}

export function road(layout: Layout): RoadPath {
  return buildRoadPath(pathPoints(layout), EMPTY_TERRAIN, Infinity,
    layout.laps > 1 ? 'circuit' : 'point-to-point')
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

export function validLayout(layout: Layout) {
  const first = layout.points[0]
  return first && layout.points.every((point, i) => {
    if (!insideLot(point)) return false
    const next = layout.points[i + 1] ?? (layout.laps > 1 ? first : undefined)
    return !next || distance(point, next) > MIN_SPACING
  })
}

function insideLot({ x, y }: Vector2) {
  return x >= LOT.margin && x <= LOT.width - LOT.margin && y >= LOT.margin && y <= LOT.height - LOT.margin
}

const PREVIEW_VERSION = 8
const DRIFT_CHECKPOINTS = Array.from({ length: DRIFT_CHECKPOINT_COUNT }, (_, i) => (i + 1) / (DRIFT_CHECKPOINT_COUNT + 1))

/** Only coordinates cross from the scratch editor. Never accept terrain or saved track metadata. */
export function driftTrack(layout: Layout): Track {
  const preset = layout.laps === circuit.laps ? circuit : sprint
  if (layout.laps !== preset.laps || layout.seconds !== preset.seconds || layout.points.length !== preset.points.length
    || !validLayout(layout)) throw new RangeError('Invalid drift layout')
  const clean = { ...preset, points: street(layout.points) }
  if (overlaps(road(clean))) throw new RangeError('Drift sections overlap')
  const routeKind = preset === circuit ? 'circuit' : 'point-to-point'
  const id = asTrackId(`drift-${routeKind}`)
  return {
    id, name: 'Drift', version: PREVIEW_VERSION, createdAt: 0, updatedAt: 0, raceRevision: 1,
    origin: 'seeded', routeKind, lighting: 'day', environmentId: 'cityscape',
    points: pathPoints(clean).map((point, index) => ({ ...point, id: `${id}-${index}` })),
    start: { ratio: 0, reversed: false }, recoveryCheckpoints: DRIFT_CHECKPOINTS,
    trees: [], terrain: EMPTY_TERRAIN,
  }
}
