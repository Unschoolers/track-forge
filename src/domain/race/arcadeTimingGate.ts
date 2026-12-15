import { ROAD_GEOMETRY } from '@/domain/config'
import { crossesRoadGate, roadGateCrossingFraction, timingGateCrossingRadius } from '@/domain/race/progress'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { roadGateGeometry } from '@/domain/track/trackGeometry'

const MISSED_GATE_GRACE_SECONDS = 2

/** 1..N are editor-authored checkpoints; N+1 is the actual start/finish line. */
export function finishGateNumber(race: Pick<RaceState, 'timingGates'>): number {
  return (race.timingGates?.length ?? 0) + 1
}

export function pendingTimingGateIndex(
  race: Pick<RaceState, 'path' | 'startPathIndex' | 'timingGates'>,
  gate: number,
): number {
  return race.timingGates?.[gate - 1] ??
    (race.path.closed ? race.startPathIndex : race.path.points.length - 1)
}

function directedProgress(index: number, count: number, start: number, reversed: boolean): number {
  const value = (reversed ? start - index : index - start) % count
  return (value + count) % count
}

/** Do not equate a large nearest-road jump with passing a checkpoint. */
function passedCircuitGateByProgress(
  race: RaceState, previous: RaceVehicle, vehicle: RaceVehicle, gateIndex: number, finish: boolean,
): boolean {
  const { startPathIndex: startIndex, reversed } = race
  const count = race.path.points.length
  const before = directedProgress(previous.pathIndex, count, startIndex, reversed)
  const after = directedProgress(vehicle.pathIndex, count, startIndex, reversed)
  const advance = (after - before + count) % count
  const window = Math.max(2, Math.min(12, Math.floor(count / 16)))
  if (advance === 0 || advance > window) return false
  const tolerance = Math.min(2, window / 2)
  if (finish) return before > count - window && after > tolerance && after < window
  const required = directedProgress(gateIndex, count, startIndex, reversed)
  // A missed stripe can remain behind the car for several frames after a
  // nearest-road index reacquires the correct arm. Do not require crossing
  // this index during the same tick; the physical beyond-plane check below
  // still rejects off-route jumps and a start-grid approach.
  return after > required + tolerance && after < count - Math.max(window, Math.floor(count / 8))
}

function clearlyBeyondGate(
  path: RaceState['path'], position: number,
  vehicle: Pick<RaceVehicle, 'x' | 'y'>, reversed: boolean,
): boolean {
  const geometry = roadGateGeometry(path, position)
  if (!geometry) return false
  const { center, tangent } = geometry
  const forward = (vehicle.x - center.x) * tangent.x + (vehicle.y - center.y) * tangent.y
  return (reversed ? -forward : forward) > 12
}

function passedStageFinish(path: RaceState['path'], vehicle: RaceVehicle): boolean {
  const last = path.points.length - 1
  const a = path.points[last - 1]
  const b = path.points[last]
  if (!a || !b || vehicle.pathIndex < last - 12) return false
  const dx = b.x - a.x
  const dy = b.y - a.y
  if (Math.hypot(dx, dy) < 0.001) return false
  return (vehicle.x - b.x) * dx + (vehicle.y - b.y) * dy > 0
}

function passedPendingTimingGate(race: RaceState, previous: RaceVehicle, vehicle: RaceVehicle, position: number, finish: boolean): boolean {
  const { path } = race
  if (!path.closed) return finish ? passedStageFinish(path, vehicle) : vehicle.pathIndex > position + 2
  if (previous.recoveryAnchorIndex !== undefined || vehicle.recoveryAnchorIndex !== undefined) return false
  return passedCircuitGateByProgress(race, previous, vehicle, position, finish)
}

function confirmedGateBypass(race: RaceState, previous: RaceVehicle, vehicle: RaceVehicle, position: number, finish: boolean): boolean {
  return passedPendingTimingGate(race, previous, vehicle, position, finish) &&
    (!race.path.closed && finish || clearlyBeyondGate(race.path, position, vehicle, race.reversed))
}

function missedGateAfterMotion(
  race: RaceState,
  context: {
    gate: number
    position: number
    pending: RaceState['missedCheckpoint']
    crossedLine: boolean
    onRoad: boolean
    wasOnRoad: () => boolean
    confirmedBypass: boolean
  },
): RaceState['missedCheckpoint'] {
  const { gate, position, pending, crossedLine, onRoad, wasOnRoad, confirmedBypass } = context
  const crossedOutsideRoad = crossedLine && (!onRoad || !wasOnRoad())
  if ((!crossedOutsideRoad && !confirmedBypass) || pending) return pending
  const geometry = roadGateGeometry(race.path, position)
  if (!geometry) return undefined
  return { gate, remainingSeconds: MISSED_GATE_GRACE_SECONDS, position: geometry.center }
}

function clearGridApproachAfterStartCrossing(
  race: RaceState,
  previous: RaceVehicle,
  vehicle: RaceVehicle,
  onRoad: boolean,
  wasOnRoad: () => boolean,
): RaceVehicle {
  if (!previous.gridApproach || !onRoad || !wasOnRoad()) return vehicle
  const crossing = roadGateCrossingFraction(
    race.path, previous, vehicle, race.startPathIndex,
    { roadRadius: timingGateCrossingRadius(ROAD_GEOMETRY.onRoadRadius, true), reversed: race.reversed, roadEnvelopeRadius: ROAD_GEOMETRY.onRoadRadius },
  )
  return crossing === undefined ? vehicle : { ...vehicle, gridApproach: false }
}

export function advanceArcadeTimingGate(
  race: RaceState,
  previous: RaceVehicle,
  vehicle: RaceVehicle,
  { elapsed, tickSeconds = 0, onRoad, wasOnRoad, onCrossing }: {
    elapsed: number; tickSeconds?: number | undefined; onRoad: boolean; wasOnRoad: () => boolean; onCrossing?: ((fraction: number) => void) | undefined
  },
): { vehicle: RaceVehicle; missedCheckpoint: RaceState['missedCheckpoint'] } {
  const { path, reversed } = race
  const missedCheckpoint = previous.player ? race.missedCheckpoint : previous.missedCheckpoint
  const count = path.points.length
  if (count < 2 || previous.finishedAt !== null) return { vehicle, missedCheckpoint }
  vehicle = clearGridApproachAfterStartCrossing(race, previous, vehicle, onRoad, wasOnRoad)
  // Sweep the same physical motion through consecutive gates in chronological
  // order, including tightly spaced authored stripes in a single tick.
  let gate = previous.nextSector
  let lastCrossing = -1
  let pending = missedCheckpoint
  const radius = timingGateCrossingRadius(ROAD_GEOMETRY.onRoadRadius, onRoad && wasOnRoad())
  const finishGate = finishGateNumber(race)
  while (gate <= finishGate) {
    const finish = gate === finishGate
    const position = pendingTimingGateIndex(race, gate)
    const crossing = roadGateCrossingFraction(path, previous, vehicle, position, { roadRadius: radius, reversed, roadEnvelopeRadius: ROAD_GEOMETRY.onRoadRadius })
    if (crossing === undefined || crossing <= lastCrossing) break
    onCrossing?.(crossing)
    lastCrossing = crossing
    pending = undefined
    if (finish) {
      const lap = previous.lap + 1
      const crossingTime = elapsed - (1 - crossing) * tickSeconds
      return { vehicle: { ...vehicle, lap, nextSector: 1, gridApproach: false, finishedAt: lap >= race.totalLaps ? crossingTime : null }, missedCheckpoint: undefined }
    }
    gate++
  }
  if (gate !== previous.nextSector) vehicle = { ...vehicle, nextSector: gate, gridApproach: false }
  const finish = gate === finishGate
  const position = pendingTimingGateIndex(race, gate)
  const crossedLine = crossesRoadGate(path, previous, vehicle, position, { roadRadius: Infinity, reversed })
  const confirmedBypass = confirmedGateBypass(race, previous, vehicle, position, finish)
  // The infinite extension of a stripe can intersect the incoming asphalt
  // of a sharp bend. That alone is not a missed gate while still on the road.
  // A true off-road bypass or confirmed route progression remains a miss.
  return {
    vehicle,
    missedCheckpoint: missedGateAfterMotion(
      race, { gate, position, pending, crossedLine, onRoad, wasOnRoad, confirmedBypass },
    ),
  }
}
