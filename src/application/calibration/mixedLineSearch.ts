import type { CarId, Track } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import type { Layout } from '@/domain/race/driftLayouts'
import { road } from '@/domain/race/driftLayouts'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import type { DriftLinePedals, DriftLineWitness } from '@/domain/race/driftLineEvidence'
import { startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { mixedDriftLayout } from '@/domain/race/mixedDriftLayout'
import { MIXED_DRIFT_INDEX } from '@/domain/race/mixedCup'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { adaptiveDriftControls } from './driftPilot'
import { searchProfiles } from './driftSearchProfiles'
import { discoverDriftLine } from './driftLineSearch'
import { discoverRaceLine, type RaceLineWitness } from './raceLineSearch'

export type CupLineWitness = RaceLineWitness & { readonly driftPoints?: number }
export const REFERENCE_ATTEMPTS = 192
const PEDAL_MODES = 2
const MICROS = 1_000_000
const drivers = [...adaptiveDriftControls, ...searchProfiles]
type Report = (attempts: number, best: number | null) => void
interface SearchScope {
  readonly car: CarId
  readonly track: Track
  readonly settings: CupRoundSettings
  readonly index: number
  readonly driftSeconds: number
}

/** Emit the exact applied pedal fractions, so the verified input tape never
 * depends on a preference or asks the server to trust a driver mode. */
function appliedInputs(layout: Layout, car: CarId, pedals: DriftLinePedals, line: DriftLineWitness): CupLineWitness {
  let run = startDriftRun(road(layout), car, layout.laps, layout.seconds)
  const inputs = line.inputs.map(([steering, throttle, braking]) => {
    const request = { steering, throttle, braking }
    const input = pedals === 'auto' ? applyDriftAutoThrottle(run, request) : request
    run = stepDriftRun(run, input)
    return input
  })
  if (run.status !== 'finished' || run.score.banked !== line.points || run.ticks !== inputs.length)
    throw new Error('Drift controls did not reproduce the reference.')
  return { inputs, timeMicros: Math.round(line.finishTicks * RACE_TICK_SECONDS * MICROS), driftPoints: line.points }
}

function bestDrift(layout: Layout, car: CarId, budget: number, report: Report) {
  const half = budget / PEDAL_MODES
  const manual = discoverDriftLine(layout, car, DEFAULT_DRIFT_BUILD, 'manual', {
    budget: half, seeds: drivers, onAttempt: report,
  }).best
  const auto = discoverDriftLine(layout, car, DEFAULT_DRIFT_BUILD, 'auto', {
    budget: half, seeds: drivers,
    onAttempt: (n, points) => report(half + n, Math.max(manual?.points ?? 0, points ?? 0) || null),
  }).best
  if (auto && (!manual || auto.points > manual.points || (auto.points === manual.points && auto.finishTicks < manual.finishTicks)))
    return appliedInputs(layout, car, 'auto', auto)
  return manual ? appliedInputs(layout, car, 'manual', manual) : null
}

export function mixedLine(scope: SearchScope, budget: number, report: Report): CupLineWitness | null {
  const { track, settings, car, driftSeconds, index } = scope
  if (index === 0) return discoverRaceLine(track, car, settings.laps, budget, { goal: 'best', onAttempt: report }).best
  if (index !== MIXED_DRIFT_INDEX) throw new Error('Unexpected mixed Cup round.')
  return bestDrift(mixedDriftLayout(track, settings.laps, driftSeconds), car, budget, report)
}
