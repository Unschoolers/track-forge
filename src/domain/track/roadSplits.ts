import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { distance } from '@/domain/geometry/math'
import { isSurfaceId, type Anchor, type RoadSplit, type Track, type TrackPoint, type Vector2 } from '@/domain/model'
import { buildRoadArmPath, tangentAt } from './pathBuilder'
import { isRecoveryCheckpointRatio, recoveryCheckpointIndex } from './recoveryCheckpoints'
import { MAX_ROAD_CONTROL_LENGTH } from './roadLength'
import type { CompiledSplit, RoadPath, RoadPathPoint } from './roadPathTypes'
import { roadSplitCrossingIssues } from './roadSplitCrossings'
import { MAX_ROAD_CONTROLS, MAX_ROAD_SPLITS } from './roadSplitLimits'

const MAX_COORDINATE = 10_000_000
const LENGTH_EPSILON = 0.000_1
const MAX_START_RATIO = 0.999_999
const MIDPOINT_FRACTION = 0.5
const sectionsByPath = new WeakMap<RoadPath['points'], ReadonlyMap<string, Section>>()
const splitSources = new WeakMap<readonly CompiledSplit[], readonly RoadSplit[]>()
const elevatedSamples = new WeakMap<RoadPath['roadSurface'], Uint32Array>()

type SplitGateInput = Pick<Track, 'start' | 'recoveryCheckpoints' | 'routeKind'>
type SplitValidationInput = SplitGateInput & Pick<Track, 'points' | 'splits'>

const REDRAW_SPLIT = 'Remove and redraw the alternate route'
const INVALID_SPLIT_CONTROLS = 'Invalid alternate road controls'
const INVALID_SECTION_IDS = 'Split endpoints need unique road section IDs'
const INVALID_SPLIT_IDS = 'Split IDs must be unique'
const INVALID_SPLIT_ENDPOINT = 'A split endpoint must be on a retained road section'
const editorActions: Readonly<Partial<Record<string, string>>> = {
  [INVALID_SPLIT_CONTROLS]: REDRAW_SPLIT,
  [INVALID_SECTION_IDS]: 'Reattach the split endpoints to the main road',
  [INVALID_SPLIT_IDS]: REDRAW_SPLIT,
  [INVALID_SPLIT_ENDPOINT]: 'Reattach the split endpoints to the main road',
  'Too many road controls': 'Remove some road points or an alternate route',
  'Too many alternate roads': 'Remove an alternate route',
  'Road split intervals cannot overlap': 'Move the split so the alternate routes do not overlap',
}

interface SplitIssue {
  readonly message: string
  readonly position?: Vector2
  readonly sectionId?: string
}

interface Section {
  readonly first: number
  readonly last: number
  readonly startDistance: number
  readonly endDistance: number
}

function pathSections(path: RoadPath): ReadonlyMap<string, Section> {
  const cached = sectionsByPath.get(path.points)
  if (cached) return cached
  const sections = new Map<string, Section>()
  let first = 0
  for (let index = 1; index <= path.points.length; index++) {
    const start = path.points[first]
    const next = path.points[index]
    if (!start || next?.sectionId === start.sectionId) continue
    sections.set(start.sectionId, { first, last: index - 1,
      startDistance: start.distance, endDistance: next?.distance ?? path.totalLength })
    first = index
  }
  sectionsByPath.set(path.points, sections)
  return sections
}

function validFraction(fraction: number): boolean {
  return Number.isFinite(fraction) && fraction >= 0 && fraction <= 1
}

/** Use authored-order arc fraction and the same snapped sample in every consumer. */
export function resolveSplitAnchor(path: RoadPath, anchor: Anchor): number {
  if (!validFraction(anchor.fraction)) return -1
  const section = pathSections(path).get(anchor.sectionId)
  if (!section) return -1
  if (anchor.fraction === 1) {
    const next = section.last + 1
    return path.closed ? next % path.points.length : Math.min(next, path.points.length - 1)
  }
  const target = section.startDistance + (section.endDistance - section.startDistance) * anchor.fraction
  return nearestSectionSample(path, section, target)
}

function nearestSectionSample(path: RoadPath, section: Section, target: number): number {
  let { first, last } = section
  while (first < last) {
    const middle = first + Math.floor((last - first) * MIDPOINT_FRACTION)
    const here = path.points[middle]?.distance ?? target
    const after = path.points[middle + 1]?.distance ?? target
    if (target < (here + after) * MIDPOINT_FRACTION) last = middle
    else first = middle + 1
  }
  return first
}

/** The sample at a retained section joint belongs to the outgoing section. */
export function splitAnchorAtSample(path: RoadPath, index: number): Anchor | undefined {
  const point = path.points[index]
  if (!point) return undefined
  const section = pathSections(path).get(point.sectionId)
  if (!section) return undefined
  const length = section.endDistance - section.startDistance
  if (length <= 0) return undefined
  return { sectionId: point.sectionId, fraction: (point.distance - section.startDistance) / length }
}

function uniqueSectionIds(points: readonly TrackPoint[]): ReadonlySet<string> | undefined {
  const ids = new Set<string>()
  for (const point of points) {
    if (!point.id || ids.has(point.id)) return undefined
    ids.add(point.id)
  }
  return ids
}

function splitReferencesValid(ids: ReadonlySet<string>, split: RoadSplit): boolean {
  return ids.has(split.entry.sectionId) && ids.has(split.exit.sectionId)
}

export function splitSectionReferencesValid(points: readonly TrackPoint[], splits: readonly RoadSplit[]): boolean {
  const ids = uniqueSectionIds(points)
  return !!ids && splits.every(split => splitReferencesValid(ids, split))
}

function validBranchControl(point: TrackPoint): boolean {
  return Number.isFinite(point.x) && Math.abs(point.x) <= MAX_COORDINATE &&
    Number.isFinite(point.y) && Math.abs(point.y) <= MAX_COORDINATE &&
    isSurfaceId(point.surface) && (point.structure === undefined || point.structure === 'surface')
}

function endpoint(point: RoadPathPoint): TrackPoint {
  return { x: point.x, y: point.y, surface: point.surface, structure: point.structure }
}

function groundAt(path: RoadPath, index: number): boolean {
  const sample = path.roadSurface.at(index)
  return path.points[index]?.structure === 'surface' &&
    Math.abs(sample.height - WORLD_ELEVATION.baseHeight) <= LENGTH_EPSILON
}

function groundThrough(path: RoadPath, entryIndex: number, exitIndex: number): boolean {
  let counts = elevatedSamples.get(path.roadSurface)
  if (!counts) {
    counts = new Uint32Array(path.points.length + 1)
    let total = 0
    for (let index = 0; index < path.points.length; index++) {
      if (!groundAt(path, index)) total++
      counts[index + 1] = total
    }
    elevatedSamples.set(path.roadSurface, counts)
  }
  return counts[entryIndex] === counts[exitIndex + 1]
}

function controlsLength(points: readonly TrackPoint[]): number {
  let length = 0
  let previous = points[0]
  for (const point of points) {
    if (previous) length += distance(previous, point)
    previous = point
  }
  return length
}

function branchAt(main: RoadPath, split: RoadSplit, remainingLength: number): CompiledSplit | string {
  const entryIndex = resolveSplitAnchor(main, split.entry)
  const exitIndex = resolveSplitAnchor(main, split.exit)
  const first = main.points[entryIndex]
  const last = main.points[exitIndex]
  if (!first || !last) return INVALID_SPLIT_ENDPOINT
  if (entryIndex >= exitIndex) return 'Rejoin after the split'
  if (!groundThrough(main, entryIndex, exitIndex)) return 'Keep both routes on ground-level road'
  const interior = split.interior.map((point, index) => ({ ...point, id: point.id ?? `point-${index}` }))
  const points = [endpoint(first), ...interior, endpoint(last)]
  if (controlsLength(points) > remainingLength) return 'The alternate roads are too long'
  const path = buildRoadArmPath(points, main.terrainSurface, [tangentAt(main, entryIndex), tangentAt(main, exitIndex)])
  if (path.totalLength <= LENGTH_EPSILON || path.points.every(point => point.segment === 0)) {
    return 'Draw an alternate route with space between its points'
  }
  if (!groundThrough(path, 0, path.points.length - 1)) return 'Keep both routes on ground-level road'
  return { id: split.id, entryIndex, exitIndex, path }
}

function locatedSplitIssue(message: string, sample?: RoadPathPoint, position: Vector2 | undefined = sample): SplitIssue {
  return { message, ...(position ? { position: { x: position.x, y: position.y } } : {}), ...(sample ? { sectionId: sample.sectionId } : {}) }
}

function authoredSplitIssue(path: RoadPath, split: RoadSplit, message: string): SplitIssue {
  const sample = path.points[resolveSplitAnchor(path, split.entry)] ?? path.points[resolveSplitAnchor(path, split.exit)]
  const position = sample ?? split.interior.find(point => Number.isFinite(point.x) && Number.isFinite(point.y))
  return locatedSplitIssue(message, sample, position)
}

function branchControlMessage(split: RoadSplit, ids: ReadonlySet<string>): string | undefined {
  if (!split.id || ids.has(split.id)) return INVALID_SPLIT_IDS
  if (!split.interior.length || !split.interior.every(validBranchControl)) return INVALID_SPLIT_CONTROLS
  return undefined
}

function* pairedBranches(path: RoadPath, splits: readonly RoadSplit[]): Generator<SplitIssue, readonly CompiledSplit[]> {
  if (splits.length > MAX_ROAD_SPLITS) {
    yield { message: 'Too many alternate roads' }
    return []
  }
  const output: CompiledSplit[] = []
  const ids = new Set<string>()
  let controls = 0
  let remainingLength = MAX_ROAD_CONTROL_LENGTH - path.totalLength
  for (const split of splits) {
    controls += split.interior.length
    const invalid = branchControlMessage(split, ids)
    if (invalid) {
      yield authoredSplitIssue(path, split, invalid)
      continue
    }
    if (controls > MAX_ROAD_CONTROLS) {
      yield authoredSplitIssue(path, split, INVALID_SPLIT_CONTROLS)
      return output
    }
    const compiled = branchAt(path, split, remainingLength)
    if (typeof compiled === 'string') {
      yield authoredSplitIssue(path, split, compiled)
      continue
    }
    if (compiled.path.totalLength > remainingLength) {
      yield authoredSplitIssue(path, split, 'The alternate roads are too long')
      continue
    }
    ids.add(split.id)
    remainingLength -= compiled.path.totalLength
    output.push(compiled)
  }
  return output.sort((left, right) => left.entryIndex - right.entryIndex)
}

function* branchIssues(path: RoadPath, splits: readonly RoadSplit[]): Generator<SplitIssue, readonly CompiledSplit[]> {
  if (splits.length === 0) return []
  const branches = yield* pairedBranches(path, splits)
  let previousExit = -1
  for (const branch of branches) {
    if (branch.entryIndex <= previousExit) {
      yield locatedSplitIssue('Road split intervals cannot overlap', path.points[branch.entryIndex])
    }
    previousExit = Math.max(previousExit, branch.exitIndex)
  }
  if (branches.length) {
    for (const { split, message, position } of roadSplitCrossingIssues(path, branches)) {
      yield locatedSplitIssue(message, path.points[split.entryIndex], position)
    }
  }
  return branches
}

/** Every route in a pair set compiles atomically and in main-road authored order. */
export function compileRoadSplits(path: RoadPath, splits: readonly RoadSplit[]): readonly CompiledSplit[] {
  const result = branchIssues(path, splits).next()
  if (!result.done) return []
  splitSources.set(result.value, splits)
  return result.value
}

export function attachRoadSplits(path: RoadPath, splits: Track['splits']): RoadPath {
  if (!splits?.length) return path
  const compiled = compileRoadSplits(path, splits)
  return compiled.length ? { ...path, splits: compiled } : path
}

function splitGateMessage(track: SplitGateInput, path: RoadPath, entryIndex: number, exitIndex: number): string | undefined {
  const isOpen = track.routeKind === 'point-to-point'
  const ratio = Math.max(0, Math.min(MAX_START_RATIO, track.start?.ratio ?? 0))
  const startIndex = isOpen ? 0 : Math.max(0, path.points.findIndex(point => point.distance >= path.totalLength * ratio))
  if (startIndex >= entryIndex && startIndex <= exitIndex) return 'Move the split away from the start'
  if (isOpen && exitIndex === path.points.length - 1) return 'Rejoin before the finish'
  if (track.recoveryCheckpoints?.some(ratio => {
    const index = recoveryCheckpointIndex(path, ratio)
    return isRecoveryCheckpointRatio(ratio) && index >= entryIndex && index <= exitIndex
  })) return 'Move the split past the checkpoint'
  return undefined
}

export function roadSplitIntervalMessage(
  track: SplitGateInput, path: RoadPath, entryIndex: number, exitIndex: number,
): string | undefined {
  if (entryIndex < 0 || exitIndex >= path.points.length || entryIndex >= exitIndex) return 'Rejoin after the split'
  const gateMessage = splitGateMessage(track, path, entryIndex, exitIndex)
  if (gateMessage) return gateMessage
  if (hasCrossingMouth(path, entryIndex) || hasCrossingMouth(path, exitIndex)) return 'Move the split away from the crossing'
  if (!groundThrough(path, entryIndex, exitIndex)) return 'Keep both routes on ground-level road'
  return undefined
}

function hasCrossingMouth(path: RoadPath, index: number): boolean {
  const mouth = path.points[index]
  return !!mouth && path.crossings.some(crossing => distance(crossing.position, mouth) < ROAD_GEOMETRY.onRoadRadius)
}

function* splitReferenceIssues(track: SplitValidationInput, path: RoadPath, splits: readonly RoadSplit[]): Generator<SplitIssue, readonly RoadSplit[]> {
  const ids = uniqueSectionIds(track.points)
  const message = INVALID_SECTION_IDS
  if (!ids) {
    yield { message }
    return []
  }
  const valid: RoadSplit[] = []
  for (const split of splits) {
    if (splitReferencesValid(ids, split)) valid.push(split)
    else yield authoredSplitIssue(path, split, message)
  }
  return valid.length === splits.length ? splits : valid
}

function* splitIssues(track: SplitValidationInput, path: RoadPath): Generator<SplitIssue, void> {
  const splits = track.splits
  if (!splits?.length) return
  const valid = yield* splitReferenceIssues(track, path, splits)
  const count = splits.reduce((total, split) => total + split.interior.length, track.points.length)
  if (count > MAX_ROAD_CONTROLS) {
    yield { message: 'Too many road controls' }
    return
  }
  const compiled = path.splits && splitSources.get(path.splits) === valid ? path.splits : yield* branchIssues(path, valid)
  for (const { entryIndex, exitIndex } of compiled) {
    const message = roadSplitIntervalMessage(track, path, entryIndex, exitIndex)
    if (message) yield locatedSplitIssue(message, path.points[entryIndex])
  }
}

export function* roadSplitValidationIssues(track: SplitValidationInput, path: RoadPath): Generator<SplitIssue, void> {
  for (const issue of splitIssues(track, path)) {
    yield { ...issue, message: editorActions[issue.message] ?? issue.message }
  }
}

export function roadSplitValidationMessage(track: SplitValidationInput, path: RoadPath): string | undefined {
  const first = splitIssues(track, path).next()
  return first.done ? undefined : first.value.message
}
