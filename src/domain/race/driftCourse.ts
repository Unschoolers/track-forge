import { ROAD_GEOMETRY } from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import { NEARBY_START_GRID_SIZE, validNearbyGridPositions } from '@/domain/race/startGrid'
import { turnAmountAt } from '@/domain/race/trackContext'
import { roadGateGeometry } from '@/domain/track/trackGeometry'
import type { RoadPath } from '@/domain/track/roadPathTypes'

export const DRIFT_HALF_WIDTH = ROAD_GEOMETRY.surfaceWidth

const WIDTH_SQUARED = DRIFT_HALF_WIDTH * DRIFT_HALF_WIDTH
export const DRIFT_CHECKPOINT_COUNT = 3
const TURN_THRESHOLD = 0.09
const MIN_BEND_SAMPLES = 4
// The canonical centerline samples are six units apart. A gap under one
// course width between same-direction peaks is part of the same bend.
const MAX_BEND_GAP_SAMPLES = 24
const DRIVING_SAMPLE_WINDOW = 12
const ROUTE_SEARCH_DIRECTIONS = 2
const SWEEP_SPACING = 18
const MAX_SWEEP_STEPS = 16
const PROJECTION_TRAVEL_RATIO = 5
const GATE_APPROACH_DISTANCE = 36
const MIN_PROGRESS = 0.0001
const LATERAL_GRACE_TICKS = 4
const LATERAL_GRACE_DISTANCE = 1

type GateKind = 'start' | 'checkpoint' | 'finish'

export interface DriftGate {
  readonly kind: GateKind
  readonly center: Vector2
  readonly tangent: Vector2
  readonly left: Vector2
  readonly right: Vector2
  readonly distance: number
  readonly cursor: number
}

interface DriftSegment {
  readonly index: number
  readonly start: Vector2
  readonly delta: Vector2
  readonly lengthSquared: number
  readonly distance: number
  readonly span: number
  readonly bend: number
  readonly seamExit: boolean
}

export interface DriftCourse {
  readonly gates: readonly DriftGate[]
  readonly laps: number
  readonly length: number
  readonly closed: boolean
  readonly segments: readonly DriftSegment[]
  readonly boundaryCells: ReadonlyMap<string, readonly DriftSegment[]>
  readonly bendCount: number
}

export interface DriftProgress {
  readonly inBounds: boolean
  readonly advancing: boolean
  readonly corner: number
  readonly lap: number
  readonly finished: boolean
  /** Total accepted checkpoints and lap/finish crossings. Start is already clear at GO. */
  readonly gate: number
  /** Furthest legal progress in world units, including completed laps. */
  readonly distance: number
  readonly finishFraction?: number
  readonly cursor: number
  readonly routeDistance: number
  readonly attached: boolean
  readonly lateralGrace: number
}

interface BendRun {
  readonly start: number
  readonly end: number
  readonly sign: number
  readonly samples: number
}

function wrap(index: number, count: number): number {
  return ((index % count) + count) % count
}

function authoredIndex(path: RoadPath, reversed: boolean, index: number): number {
  if (!reversed) return index % path.points.length
  return path.closed ? wrap(-index, path.points.length) : path.points.length - index - 1
}

function turnsByDirection(turns: readonly number[]): BendRun[] {
  const runs: BendRun[] = []
  let start = 0
  let sign = 0
  for (const [index, turn] of turns.entries()) {
    const next = Math.abs(turn) >= TURN_THRESHOLD ? Math.sign(turn) : 0
    if (next === sign) continue
    if (sign) addBendRun(runs, start, index, sign)
    start = index
    sign = next
  }
  if (sign) addBendRun(runs, start, turns.length, sign)
  return runs
}

function addBendRun(runs: BendRun[], start: number, end: number, sign: number): void {
  const previous = runs.at(-1)
  const samples = end - start
  if (previous?.sign === sign && start - previous.end < MAX_BEND_GAP_SAMPLES) {
    runs[runs.length - 1] = { start: previous.start, end, sign, samples: previous.samples + samples }
  } else {
    runs.push({ start, end, sign, samples })
  }
}

function joinedSeam(first: BendRun | undefined, last: BendRun | undefined, count: number): BendRun | undefined {
  if (!first || !last || first === last || first.sign !== last.sign) return undefined
  return count - last.end + first.start < MAX_BEND_GAP_SAMPLES ? last : undefined
}

function assignBends(turns: readonly number[], closed: boolean) {
  const runs = turnsByDirection(turns)
  const first = runs[0]
  const seam = closed ? joinedSeam(first, runs.at(-1), turns.length) : undefined
  const ids = new Array<number>(turns.length).fill(0)
  let count = 0
  for (const run of runs) {
    if (run === seam) continue
    const joinsSeam = seam && run === first
    const samples = run.samples + (joinsSeam ? seam.samples : 0)
    if (samples < MIN_BEND_SAMPLES) continue
    const id = ++count * run.sign
    ids.fill(id, joinsSeam ? 0 : run.start, run.end)
    if (joinsSeam) ids.fill(id, seam.start)
  }
  return { ids, count, seamStart: seam && ids[0] ? seam.start : Infinity }
}

function routeDistance(path: RoadPath, reversed: boolean, index: number): number {
  const point = path.points[authoredIndex(path, reversed, index)]
  if (index === 0) return 0
  if (index >= path.points.length || !point) return path.totalLength
  return reversed ? path.totalLength - point.distance : point.distance
}

function compileSegments(path: RoadPath, reversed: boolean) {
  const segmentCount = path.points.length - Number(!path.closed)
  const turns = Array.from({ length: segmentCount }, (_, index) =>
    turnAmountAt(path, authoredIndex(path, reversed, index)) * (reversed ? -1 : 1))
  const bends = assignBends(turns, path.closed)
  const segments: DriftSegment[] = []
  for (let index = 0; index < segmentCount; index++) {
    const start = path.points[authoredIndex(path, reversed, index)]
    const end = path.points[authoredIndex(path, reversed, index + 1)]
    if (!start || !end) continue
    const delta = { x: end.x - start.x, y: end.y - start.y }
    const distance = routeDistance(path, reversed, index)
    segments.push({ index, start, delta, distance, span: routeDistance(path, reversed, index + 1) - distance,
      lengthSquared: dot(delta, delta), bend: bends.ids[index] ?? 0, seamExit: index >= bends.seamStart })
  }
  return { segments, bendCount: bends.count }
}

function offset(center: Vector2, tangent: Vector2, lateral: number): Vector2 {
  return { x: center.x - tangent.y * lateral, y: center.y + tangent.x * lateral }
}

// Signed pad centers in half-pad units. Leave room for wide cars in two-
// and four-player rooms, then fill the gaps without adding a slower back row.
const DRIFT_GRID_CENTERS = [-3, 3, -7, 7, -1, 1, -5, 5] as const

export function nearbyDriftGridPosition(course: DriftCourse, grid: readonly number[]) {
  if (!validNearbyGridPositions(grid)) throw new RangeError('Invalid Nearby Drift grid')
  const slot = grid[0]
  const center = slot === undefined ? undefined : DRIFT_GRID_CENTERS[slot]
  const gate = course.gates[0]
  if (center === undefined || !gate) throw new Error('Missing Nearby Drift start')
  const lane = center * DRIFT_HALF_WIDTH / NEARBY_START_GRID_SIZE
  return { ...offset(gate.center, gate.tangent, lane), lane }
}

function gateAt(path: RoadPath, reversed: boolean, position: number, gate: Pick<DriftGate, 'kind' | 'distance' | 'cursor'>): DriftGate | undefined {
  const geometry = roadGateGeometry(path, position)
  if (!geometry) return undefined
  const { center } = geometry
  const tangent = reversed ? { x: -geometry.tangent.x, y: -geometry.tangent.y } : geometry.tangent
  return { ...gate, center, tangent, left: offset(center, tangent, DRIFT_HALF_WIDTH),
    right: offset(center, tangent, -DRIFT_HALF_WIDTH) }
}

function compileGates(path: RoadPath, reversed: boolean): DriftGate[] {
  if (path.points.length <= 1) return []
  const segments = path.points.length - Number(!path.closed)
  const gates: DriftGate[] = []
  for (let index = 0; index <= DRIFT_CHECKPOINT_COUNT + 1; index++) {
    const travelPosition = index * segments / (DRIFT_CHECKPOINT_COUNT + 1)
    const lower = Math.floor(travelPosition)
    const lowerDistance = routeDistance(path, reversed, lower)
    const upperDistance = routeDistance(path, reversed, lower + 1)
    const distance = lowerDistance + (upperDistance - lowerDistance) * (travelPosition - lower)
    const position = reversed ? segments - travelPosition : travelPosition
    const kind = index === 0 ? 'start' : index === DRIFT_CHECKPOINT_COUNT + 1 ? 'finish' : 'checkpoint'
    const gate = gateAt(path, reversed, position, { kind, distance, cursor: lower })
    if (gate) gates.push(gate)
  }
  return gates
}

function boundaryCellKey(x: number, y: number): string {
  return `${x}:${y}`
}

function boundaryCellAxis(value: number): number {
  return Math.floor(value / DRIFT_HALF_WIDTH)
}

function addBoundarySegment(cells: Map<string, DriftSegment[]>, key: string, segment: DriftSegment): void {
  const cell = cells.get(key)
  if (cell) cell.push(segment)
  else cells.set(key, [segment])
}

function indexBoundary(segments: readonly DriftSegment[]): ReadonlyMap<string, readonly DriftSegment[]> {
  const cells = new Map<string, DriftSegment[]>()
  for (const segment of segments) {
    const { start, delta } = segment
    const minX = boundaryCellAxis(start.x + Math.min(0, delta.x) - DRIFT_HALF_WIDTH)
    const maxX = boundaryCellAxis(start.x + Math.max(0, delta.x) + DRIFT_HALF_WIDTH)
    const minY = boundaryCellAxis(start.y + Math.min(0, delta.y) - DRIFT_HALF_WIDTH)
    const maxY = boundaryCellAxis(start.y + Math.max(0, delta.y) + DRIFT_HALF_WIDTH)
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        addBoundarySegment(cells, boundaryCellKey(x, y), segment)
      }
    }
  }
  return cells
}

export function createDriftCourse(path: RoadPath, laps: number, reversed = false): DriftCourse {
  const { segments, bendCount } = compileSegments(path, reversed)
  return { gates: compileGates(path, reversed), laps: path.closed ? Math.max(1, Math.floor(laps)) : 1,
    length: path.totalLength, closed: path.closed, segments, boundaryCells: indexBoundary(segments), bendCount }
}

export function initialDriftProgress(course: DriftCourse): DriftProgress {
  const attached = course.segments.length > 0
  return { inBounds: attached, attached, advancing: false, corner: 0, lap: 1, finished: false, gate: 0,
    distance: 0, cursor: 0, routeDistance: 0, lateralGrace: 0 }
}

function dot(a: Vector2, b: Vector2): number {
  return a.x * b.x + a.y * b.y
}

function subtract(a: Vector2, b: Vector2): Vector2 {
  return { x: a.x - b.x, y: a.y - b.y }
}

function atFraction(from: Vector2, delta: Vector2, fraction: number): Vector2 {
  return { x: from.x + delta.x * fraction, y: from.y + delta.y * fraction }
}

function segmentRatio(segment: DriftSegment, point: Vector2): number {
  return segment.lengthSquared === 0 ? 0 : clamp(dot(subtract(point, segment.start), segment.delta) / segment.lengthSquared, 0, 1)
}

function projectedDistanceSquared(segment: DriftSegment, point: Vector2, fraction: number): number {
  const gap = subtract(point, atFraction(segment.start, segment.delta, fraction))
  return dot(gap, gap)
}

function boundarySegments(course: DriftCourse, point: Vector2): readonly DriftSegment[] | undefined {
  return course.boundaryCells.get(boundaryCellKey(boundaryCellAxis(point.x), boundaryCellAxis(point.y)))
}

function insideBoundary(course: DriftCourse, point: Vector2): boolean {
  return boundarySegments(course, point)?.some(segment =>
    projectedDistanceSquared(segment, point, segmentRatio(segment, point)) <= WIDTH_SQUARED) ?? false
}

interface Projection {
  readonly segment: DriftSegment
  readonly cursor: number
  readonly distance: number
}

function projectLocal(course: DriftCourse, point: Vector2, cursor: number): Projection | undefined {
  let best: Projection | undefined
  let limit = WIDTH_SQUARED
  const count = course.segments.length
  const window = Math.min(DRIVING_SAMPLE_WINDOW, Math.floor(count / ROUTE_SEARCH_DIRECTIONS))
  for (let index = cursor - window; index <= cursor + window; index++) {
    const segment = course.segments[course.closed ? wrap(index, count) : index]
    if (!segment) continue
    const ratio = segmentRatio(segment, point)
    const distanceSquared = projectedDistanceSquared(segment, point, ratio)
    if (distanceSquared > limit || (distanceSquared === limit && best && Math.abs(index - cursor) >= Math.abs(best.cursor - cursor))) continue
    const lapOffset = course.closed ? Math.floor(index / count) * course.length : 0
    const distance = lapOffset + segment.distance + segment.span * ratio
    best = { segment, cursor: index, distance }
    limit = distanceSquared
  }
  return best
}

function crossingFraction(gate: DriftGate, from: Vector2, delta: Vector2): number | undefined {
  const origin = subtract(from, gate.center)
  const before = dot(origin, gate.tangent)
  const motion = dot(delta, gate.tangent)
  if (before >= 0 || motion <= 0 || before + motion < 0) return undefined
  const fraction = -before / motion
  const impact = atFraction(origin, delta, fraction)
  const lateral = -impact.x * gate.tangent.y + impact.y * gate.tangent.x
  return Math.abs(lateral) <= DRIFT_HALF_WIDTH ? fraction : undefined
}

function bendId(course: DriftCourse, projection: Projection): number {
  const { bend, seamExit } = projection.segment
  if (bend === 0) return 0
  const lap = course.closed ? Math.max(0, Math.floor(projection.cursor / course.segments.length) + Number(seamExit)) : 0
  return Math.sign(bend) * (Math.abs(bend) + course.bendCount * lap)
}

function nextGate(course: DriftCourse, accepted: number) {
  if (accepted < 0) return undefined
  const perLap = course.gates.length - 1
  const lap = Math.floor(accepted / perLap)
  const gate = course.gates[(accepted % perLap) + 1]
  return gate ? { gate, distance: lap * course.length + gate.distance, cursor: lap * course.segments.length + gate.cursor } : undefined
}

/** Recover at Start or the last accepted line without reopening previously scored distance. */
export function recoverDriftProgress(course: DriftCourse, previous: DriftProgress): DriftProgress {
  if (previous.finished) return previous
  const anchor = nextGate(course, previous.gate - 1)
  const attached = course.segments.length > 0
  return { ...previous, attached, inBounds: attached, advancing: false, corner: 0, lateralGrace: 0,
    cursor: anchor?.cursor ?? 0, routeDistance: anchor?.distance ?? 0 }
}

function rejoinInterval(course: DriftCourse, previous: DriftProgress, point: Vector2): Projection | undefined {
  const begin = nextGate(course, previous.gate - 1)?.distance ?? 0
  const end = nextGate(course, previous.gate)?.distance ?? 0
  const lap = previous.lap - 1
  let best: Projection | undefined
  let limit = WIDTH_SQUARED
  for (const segment of boundarySegments(course, point) ?? []) {
    const ratio = segmentRatio(segment, point)
    const distance = lap * course.length + segment.distance + segment.span * ratio
    const distanceSquared = projectedDistanceSquared(segment, point, ratio)
    if (distanceSquared > limit) continue
    limit = distanceSquared
    best = { segment, cursor: lap * course.segments.length + segment.index, distance }
  }
  return best && best.distance >= begin && best.distance < end ? best : undefined
}

interface CourseStep {
  readonly from: Vector2
  readonly delta: Vector2
  readonly to: Vector2
  readonly travel: number
}

function projectStep(course: DriftCourse, previous: DriftProgress, step: CourseStep): Projection | undefined {
  if (!previous.attached) return rejoinInterval(course, previous, step.to)
  const contact = projectLocal(course, step.to, previous.cursor)
  const reach = step.travel * PROJECTION_TRAVEL_RATIO + MIN_PROGRESS
  return contact && Math.abs(contact.distance - previous.routeDistance) <= reach ? contact : undefined
}

function acceptGate(course: DriftCourse, previous: DriftProgress, step: CourseStep): DriftProgress {
  const pending = nextGate(course, previous.gate)
  if (!previous.attached || !pending || Math.abs(previous.routeDistance - pending.distance) > GATE_APPROACH_DISTANCE) return previous
  const crossing = crossingFraction(pending.gate, step.from, step.delta)
  if (crossing === undefined) return previous
  const distance = Math.max(previous.distance, pending.distance)
  const next = { ...previous, gate: previous.gate + 1, distance }
  if (pending.gate.kind !== 'finish') return next
  if (previous.lap < course.laps) return { ...next, lap: next.lap + 1 }
  return { ...next, finished: true, inBounds: true, finishFraction: crossing,
    advancing: distance > previous.distance + MIN_PROGRESS }
}

function stepProgress(course: DriftCourse, previous: DriftProgress, step: CourseStep): DriftProgress {
  const throughGate = acceptGate(course, previous, step)
  if (throughGate.finished) return throughGate
  const projection = projectStep(course, previous, step)
  const attached = projection !== undefined
  const inBounds = attached || insideBoundary(course, step.to)
  const next = { ...throughGate, inBounds, advancing: false, attached }
  return projection ? projectProgress(course, next, projection, step.delta, previous.attached) : { ...next, corner: 0 }
}

function projectProgress(course: DriftCourse, progress: DriftProgress, projection: Projection, delta: Vector2, wasAttached: boolean): DriftProgress {
  const pending = nextGate(course, progress.gate)
  const next = { ...progress, cursor: projection.cursor, routeDistance: projection.distance, corner: bendId(course, projection) }
  if (!wasAttached) return { ...next, distance: Math.max(next.distance, projection.distance), lateralGrace: 0 }
  const aligned = dot(delta, projection.segment.delta) >= 0
  if (!aligned || !pending || projection.distance >= pending.distance) return next
  const fresh = projection.distance > progress.distance + MIN_PROGRESS
  if (fresh) return { ...next, distance: projection.distance, advancing: true }
  const lateral = next.corner !== 0 && next.distance - projection.distance <= LATERAL_GRACE_DISTANCE &&
    projection.distance + MIN_PROGRESS >= progress.routeDistance && dot(delta, delta) > MIN_PROGRESS
  return { ...next, advancing: lateral && progress.lateralGrace > 0 }
}

function summarizeSweep(previous: DriftProgress, next: DriftProgress, stayedInBounds: boolean, stayedAttached: boolean): DriftProgress {
  const fresh = next.distance > previous.distance + MIN_PROGRESS && next.advancing
  const lateralGrace = fresh ? LATERAL_GRACE_TICKS : Math.max(0, previous.lateralGrace - 1)
  return { ...next, inBounds: next.inBounds && (stayedInBounds || !previous.inBounds),
    advancing: stayedAttached && next.advancing, lateralGrace: stayedAttached ? lateralGrace : 0 }
}

export function advanceDriftProgress(course: DriftCourse, previous: DriftProgress, from: Vector2, to: Vector2): DriftProgress {
  if (previous.finished) return previous
  const movement = subtract(to, from)
  const travel = Math.hypot(movement.x, movement.y)
  const gateSpacing = course.length / Math.max(1, course.gates.length - 1)
  const steps = Math.ceil(travel / Math.min(SWEEP_SPACING, gateSpacing || SWEEP_SPACING))
  if (steps > MAX_SWEEP_STEPS || !Number.isFinite(travel)) {
    return { ...previous, inBounds: insideBoundary(course, to), attached: false, advancing: false, corner: 0, lateralGrace: 0 }
  }
  if (steps === 0) return { ...previous, inBounds: insideBoundary(course, to), advancing: false, lateralGrace: 0 }

  let stepFrom = from
  let stayedInBounds = insideBoundary(course, from)
  let next = { ...previous, attached: previous.attached && stayedInBounds }
  let stayedAttached = next.attached
  for (let index = 1; index <= steps; index++) {
    const stepTo = atFraction(from, movement, index / steps)
    next = stepProgress(course, next, { from: stepFrom, delta: subtract(stepTo, stepFrom), to: stepTo, travel: travel / steps })
    if (next.finishFraction !== undefined) {
      return { ...next, inBounds: stayedInBounds, advancing: stayedAttached && next.advancing,
        finishFraction: (index - 1 + next.finishFraction) / steps }
    }
    stayedInBounds &&= next.inBounds
    stayedAttached &&= next.attached
    stepFrom = stepTo
  }
  return summarizeSweep(previous, next, stayedInBounds, stayedAttached)
}
