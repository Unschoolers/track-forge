import { isCupOptimization, optimizedLine, optimizeLines, type CupOptimization } from '@/application/calibration/cupLineOptimization'
import { CUP_SEARCH_BUDGET, MAX_REFERENCE_ATTEMPTS } from '@/application/calibration/lineSearch'
import { type CupLineSearchScope, type CupLineWitness, getCupLineBest, REFERENCE_ATTEMPTS, searchCupLineReference } from '@/application/calibration/mixedLineSearch'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { isCarId } from '@/domain/carId'
import { MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { driftTrack } from '@/domain/race/driftLayouts'
import { MIXED_DRIFT_INDEX, mixedCupBreakdown, MIXED_DISPLAY_SCALE } from '@/domain/race/mixedCup'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import { readDriftReferenceInput } from './driftReferenceReport'

export async function comparisonScopes(race: string, drift: string, car: string, laps: number) {
  if (!isCarId(car)) throw new RangeError('Invalid featured car')
  const parsed = await parseSharedTrackImport(race)
  if (!parsed.ok) throw new Error(parsed.message)
  const courses = readDriftReferenceInput(drift)
  const layout = courses[0]?.layout
  if (!layout || courses.length !== 1) throw new RangeError('Select a single Drift layout')
  if (!isRaceLapCount(laps) || !isRaceLapCount(layout.laps) || laps > MAX_CUP_ROUND_LAPS || layout.laps > MAX_CUP_ROUND_LAPS ||
      (parsed.track.routeKind === 'point-to-point' && laps !== 1)) throw new RangeError('Invalid Cup lap count')
  const settings = { laps, lighting: 'day', weather: 'clear' } as const
  const common = { car, driftSeconds: layout.seconds }
  return [
    { ...common, settings, track: parsed.track, index: 0 },
    { ...common, settings: { ...settings, laps: layout.laps }, track: driftTrack(layout), index: MIXED_DRIFT_INDEX },
  ] as const satisfies readonly CupLineSearchScope[]
}

function metric(line: CupLineWitness | null) {
  return line?.driftPoints ?? line?.timeMicros ?? null
}

function round(scope: CupLineSearchScope, report: (round: number, completed: number, budget: number) => void) {
  const initial = searchCupLineReference(scope)
  const whole = initial.checkpoint
  let state: CupOptimization = { whole, quality: whole.quality, convergence: whole.convergence,
    ...(initial.attempts === MAX_REFERENCE_ATTEMPTS ? { sectors: whole } : {}) }
  while (state.quality.attempts < CUP_SEARCH_BUDGET) {
    const decoded: unknown = JSON.parse(JSON.stringify(state))
    if (!isCupOptimization(decoded)) throw new Error('Invalid saved Cup optimization')
    state = optimizeLines(scope, REFERENCE_ATTEMPTS, decoded)
    report(scope.index, state.quality.attempts, CUP_SEARCH_BUDGET)
  }
  if (!state.sectors || !isCupOptimization(state)) throw new Error('Incomplete comparison')
  const replay = (checkpoint: typeof whole) => metric(getCupLineBest(scope, checkpoint))
  const best = optimizedLine(scope, state)
  return {
    reference: metric(initial.best), referenceAttempts: initial.attempts,
    whole: replay(state.whole), sectors: replay(state.sectors), best: metric(best),
    quality: state.quality,
  }
}

export function compareCupLines(scopes: Awaited<ReturnType<typeof comparisonScopes>>, report: Parameters<typeof round>[1]) {
  const raceMicros = round(scopes[0], report)
  const driftPoints = round(scopes[1], report)
  const result = { raceMicros, driftPoints }
  if (!raceMicros.reference || !driftPoints.reference || !raceMicros.best || !driftPoints.best) return result
  const calibration = { raceMicros: raceMicros.reference, driftPoints: driftPoints.reference, driftSeconds: scopes[1].driftSeconds }
  const points = mixedCupBreakdown(calibration, raceMicros.best, driftPoints.best)
  return { ...result, cupPoints: { race: points.race / MIXED_DISPLAY_SCALE, drift: points.drift / MIXED_DISPLAY_SCALE } }
}
