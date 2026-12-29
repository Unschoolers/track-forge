import { ROAD_GEOMETRY } from '@/domain/config'
import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { roadGateCrossingFraction, timingGateCrossingRadius } from '@/domain/race/progress'
import type { RaceState } from '@/domain/race/raceState'
import { nearestPathPoint } from '@/domain/track/pathBuilder'
import { ghostPoseAt, type GhostFrame, type GhostRun } from './ghostReplay'

const PLAYBACK_SEARCH_RADIUS = 24
const MAX_SEGMENT_LENGTH = 48
const MAX_SUBDIVISIONS = 4
const roadEnvelopeRadius = ROAD_GEOMETRY.onRoadRadius
const roadRadius = timingGateCrossingRadius(roadEnvelopeRadius, true)

interface PlaybackPoint extends GhostFrame { readonly pathIndex: number }

function collectCrossings(race: RaceState, before: PlaybackPoint, after: PlaybackPoint, times: number[]): void {
  const count = finishGateNumber(race)
  const options = { roadRadius, roadEnvelopeRadius, reversed: race.reversed }
  let previous = -1
  for (let gate = times.length % count + 1; gate <= count; gate++) {
    const index = pendingTimingGateIndex(race, gate)
    const fraction = roadGateCrossingFraction(race.path, before, after, index, options)
    if (fraction === undefined || fraction <= previous) break
    times.push(before.t + fraction * (after.t - before.t))
    previous = fraction
  }
}

// Compacted recordings may span more than the gate sweep's route window.
// Subdivide only long segments, using the renderer's own interpolation.
function* playbackFrames(ghost: GhostRun): Iterable<GhostFrame> {
  let previous = ghost.frames[0]
  if (!previous) return
  for (const frame of ghost.frames) {
    const distance = Math.hypot(frame.x - previous.x, frame.y - previous.y)
    const steps = frame.cut ? 0 : Math.min(MAX_SUBDIVISIONS, Math.ceil(distance / MAX_SEGMENT_LENGTH))
    for (let i = 1; i < steps; i++) {
      const pose = ghostPoseAt(ghost, previous.t + (frame.t - previous.t) * i / steps)
      if (pose) yield pose
    }
    yield frame
    previous = frame
  }
}

/**
 * HUD and post-race analysis only. A ghost replay without complete splits can be timed against the same
 * linear motion as ghostPoseAt. Never interpolate through a recovery or use
 * a partial sequence that could align a checkpoint with the wrong lap.
 */
export function ghostPlaybackSplits(race: RaceState, ghost: GhostRun): readonly number[] | undefined {
  if (!race.timingGates?.length) return undefined
  const expected = finishGateNumber(race) * race.totalLaps
  const times: number[] = []
  let before: PlaybackPoint | undefined
  let pathIndex = race.startPathIndex
  for (const frame of playbackFrames(ghost)) {
    if (times.length >= expected) return undefined
    // A respawn may land far outside the usual followed-road search window.
    const local = nearestPathPoint(race.path, frame, pathIndex, PLAYBACK_SEARCH_RADIUS)
    const nearest = frame.cut && local?.distance !== 0 ? nearestPathPoint(race.path, frame) : local
    if (!nearest) return undefined
    pathIndex = nearest.index
    const after = { ...frame, pathIndex }
    if (before && !frame.cut) collectCrossings(race, before, after, times)
    before = after
  }
  if (times.length !== expected || before?.t !== ghost.time) return undefined
  // The final pose is sampled at tick end but stamped with the official finish time.
  times[expected - 1] = ghost.time
  return times
}
