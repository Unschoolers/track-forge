import { ROAD_GEOMETRY } from '@/domain/config'
import type { RoadSplit, Track } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { isRecoveryCheckpointRatio, MAX_RECOVERY_CHECKPOINTS, recoveryCheckpointIndex } from '@/domain/track/recoveryCheckpoints'
import { resolveSplitAnchor } from '@/domain/track/roadSplits'
import { isSafeRoadRecoverySample } from '@/domain/track/waterExposure'

const MAX_START_RATIO = 0.999_999

interface SplitInterval {
  readonly entry: number
  readonly exit: number
}

interface CheckpointCourse extends Pick<Track, 'start'> {
  readonly splits: readonly RoadSplit[]
  readonly recoveryCheckpoints: readonly number[]
}

/** Return null for a no-op, so editor history is not polluted. */
export function toggleAuthoredCheckpoint(
  checkpoints: readonly number[],
  ratio: number,
): readonly number[] | null {
  if (!isRecoveryCheckpointRatio(ratio)) return null
  if (checkpoints.includes(ratio)) return checkpoints.filter(mark => mark !== ratio)
  if (checkpoints.length >= MAX_RECOVERY_CHECKPOINTS) return null
  return [...checkpoints, ratio].sort((a, b) => a - b)
}

export function moveAuthoredCheckpoint(
  checkpoints: readonly number[],
  from: number,
  to: number,
): readonly number[] | null {
  if (!isRecoveryCheckpointRatio(to) || !checkpoints.includes(from) ||
      from === to || checkpoints.includes(to)) return null
  return [...checkpoints.filter(mark => mark !== from), to].sort((a, b) => a - b)
}

function splitInterval(path: RoadPath, split: RoadSplit): SplitInterval {
  return { entry: resolveSplitAnchor(path, split.entry), exit: resolveSplitAnchor(path, split.exit) }
}

function splitContains(interval: SplitInterval, index: number): boolean {
  return index >= interval.entry && index <= interval.exit
}

function circuitStartIndex(path: RoadPath, ratio: number): number {
  if (!path.closed) return 0
  const distance = path.totalLength * Math.max(0, Math.min(MAX_START_RATIO, ratio))
  return Math.max(0, path.points.findIndex(point => point.distance >= distance))
}

function splitCheckpointTraversal(path: RoadPath, interval: SplitInterval, reversed: boolean) {
  const length = path.points.length
  if (!path.closed) {
    const samples = length - 1
    return { samples, rejoin: interval.exit, direction: 1, availableSteps: samples - interval.exit - 1 }
  }
  return { samples: length, rejoin: reversed ? interval.entry : interval.exit, direction: reversed ? -1 : 1, availableSteps: length - 1 }
}

function occupiedCheckpointDistances(path: RoadPath, rejoin: number, start: number, ratios: readonly number[]): number[] {
  const indices = ratios.filter(isRecoveryCheckpointRatio).map(ratio => recoveryCheckpointIndex(path, ratio))
  const boundaries = path.closed ? [rejoin, start] : [rejoin, start, path.points.length - 1]
  return [...boundaries, ...indices].flatMap(index => {
    const sample = path.points[index]
    return sample ? [sample.distance] : []
  })
}

function hasCheckpointClearance(path: RoadPath, distance: number, occupied: readonly number[]): boolean {
  return occupied.every(position => {
    const gap = Math.abs(position - distance)
    return Math.min(gap, path.closed ? path.totalLength - gap : gap) >= ROAD_GEOMETRY.onRoadRadius
  })
}

/** Move only bypassed gates to the shared stretch after the driving-direction rejoin. */
export function relocateSplitCheckpoints(
  course: CheckpointCourse, path: RoadPath, split: RoadSplit,
): readonly number[] | undefined {
  const interval = splitInterval(path, split)
  const checkpoints = course.recoveryCheckpoints
  if (interval.entry < 0 || interval.entry >= interval.exit || checkpoints.length === 0) return checkpoints
  const retained = checkpoints.filter(ratio =>
    !isRecoveryCheckpointRatio(ratio) || !splitContains(interval, recoveryCheckpointIndex(path, ratio)))
  const count = checkpoints.length - retained.length
  if (count === 0) return checkpoints
  const targets = splitCheckpointTargets(course, path, interval, retained, count)
  return targets.length === count ? [...retained, ...targets].sort((a, b) => a - b) : undefined
}

function splitCheckpointTargets(
  course: CheckpointCourse, path: RoadPath, interval: SplitInterval, retained: readonly number[], count: number,
): readonly number[] {
  const length = path.points.length
  const { samples, rejoin, direction, availableSteps } = splitCheckpointTraversal(path, interval, course.start?.reversed === true)
  const start = circuitStartIndex(path, course.start?.ratio ?? 0)
  const occupied = occupiedCheckpointDistances(path, rejoin, start, retained)
  const otherSplits = course.splits.map(split => splitInterval(path, split))
  const targets: number[] = []
  for (let step = 1; step <= availableSteps && targets.length < count; step++) {
    const index = (rejoin + step * direction + length) % length
    if (index === start || otherSplits.some(interval => splitContains(interval, index))) break
    const sample = path.points[index]
    // Clear the junction and keep each moved stripe apart from all other checkpoints.
    if (!sample || !hasCheckpointClearance(path, sample.distance, occupied) || !isSafeRoadRecoverySample(path, index)) continue
    targets.push(index / samples)
    occupied.push(sample.distance)
  }
  return targets
}
