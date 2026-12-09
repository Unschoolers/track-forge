import { CAR_IDS, type CarId } from '@/domain/model'
import { createPlayerStatAllocation, DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_FACTORY_POINTS,
  PLAYER_STAT_MAX, PLAYER_STAT_MIN, type PlayerAttribute, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { PLAYER_TUNING_REVISION, resolvePlayerTuning } from '@/domain/race/playerTuning'
import { GARAGE_SURFACES, MIN_SLIP_SAMPLE_SPEED, runGarageProbe } from './garagePhysicsProbes'

export interface GarageProbeBuild {
  readonly attribute: PlayerAttribute | 'factory'
  readonly points: number
  readonly allocation: PlayerStatAllocation
}

/** Hold all donors constant across a sweep, including its point-five control.
 * A 10/5/5/5/5 allocation is not legal; donors must total at most 15. */
export function garageProbeBuilds(car: CarId): readonly GarageProbeBuild[] {
  return [{ attribute: 'factory', points: PLAYER_FACTORY_POINTS, allocation: DEFAULT_PLAYER_BUILDS[car] },
    ...PLAYER_ATTRIBUTES.flatMap(attribute => {
      const donors = PLAYER_ATTRIBUTES.filter(key => key !== attribute)
      const base = { ...DEFAULT_PLAYER_BUILDS[car] }
      donors.forEach((key, index) => { base[key] = index === 0 ? 3 : 4 })
      return Array.from({ length: PLAYER_STAT_MAX - PLAYER_STAT_MIN + 1 }, (_, index) => {
        const points = index + PLAYER_STAT_MIN
        return { attribute, points, allocation: createPlayerStatAllocation({ ...base, [attribute]: points }) }
      })
    }),
  ]
}

type GarageProbe = ReturnType<typeof runGarageProbe>
function metrics(probe: GarageProbe) {
  return {
    maxSpeed: probe.straight.maxSpeed,
    finalSpeed: probe.straight.finalSpeed,
    timeTo50: probe.straight.secondsToSpeed[0] ?? null,
    timeTo100: probe.straight.secondsToSpeed[1] ?? null,
    timeTo150: probe.straight.secondsToSpeed[2] ?? null,
    lowStopDistance: probe.braking.low.stopped ? probe.braking.low.distance : null,
    highStopDistance: probe.braking.high.stopped ? probe.braking.high.distance : null,
    highBrakeTurnRotation: probe.brakeTurn.high.finalRotationDegrees,
    highBrakeTurnSlip: probe.brakeTurn.high.peakSlipDegrees,
    lowTurnRotation: probe.handling.low.finalRotationDegrees,
    highTurnRotation: probe.handling.high.finalRotationDegrees,
    lowTurnRadius: probe.handling.low.effectiveTurnRadius,
    highTurnRadius: probe.handling.high.effectiveTurnRadius,
    highTurnSlip: probe.handling.high.meanSlipDegrees,
    transitionSpeed1s: probe.transition.speeds[0] ?? null,
    transitionSpeed3s: probe.transition.speeds[1] ?? null,
    transitionSpeed5s: probe.transition.speeds[2] ?? null,
  }
}
type Metrics = ReturnType<typeof metrics>

function differences(current: Metrics, previous: Metrics) {
  return Object.fromEntries((Object.keys(current) as (keyof Metrics)[]).map(key => {
    const a = current[key]
    const b = previous[key]
    return [key, a === null || b === null ? null : a - b]
  }))
}

export function runGaragePhysicsMatrix() {
  const rows = CAR_IDS.flatMap(car => garageProbeBuilds(car).flatMap(build => {
    const physics = resolvePlayerTuning(car, { revision: PLAYER_TUNING_REVISION, allocation: build.allocation })
    return GARAGE_SURFACES.map(surface => ({
      car, surface, ...build, probe: runGarageProbe(car, surface, physics),
    }))
  }))
  const byKey = new Map(rows.map(row => [[row.car, row.surface, row.attribute, row.points].join('/'), row]))
  const pointDeltas = rows.filter(row => row.attribute !== 'factory' && row.points > PLAYER_STAT_MIN).map(row => {
    const previous = byKey.get([row.car, row.surface, row.attribute, row.points - 1].join('/'))
    if (!previous) throw new Error('Missing preceding garage point measurement')
    return { car: row.car, surface: row.surface, attribute: row.attribute, from: previous.points,
      to: row.points, changes: differences(metrics(row.probe), metrics(previous.probe)) }
  })
  return { schemaVersion: 2, tuningRevision: PLAYER_TUNING_REVISION, physicsHz: 60, minSlipSampleSpeed: MIN_SLIP_SAMPLE_SPEED,
    experimentsPerRow: 8, rows, pointDeltas }
}
