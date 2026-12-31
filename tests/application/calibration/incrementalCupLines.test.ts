// @vitest-environment node
import { expect, it } from 'vitest'
import { isCupOptimization, optimizedLine, optimizeLines } from '@/application/calibration/cupLineOptimization'
import { CUP_SEARCH_BUDGET, MAX_LINE_ATTEMPTS } from '@/application/calibration/lineSearch'
import {
  type CupLineBatch, type CupLineSearchScope, getCupLineBest, isCupLineCheckpoint, MAX_REFERENCE_ATTEMPTS,
  mixedLine, REFERENCE_ATTEMPTS, searchCupLineBatch, searchCupLineReference,
} from '@/application/calibration/mixedLineSearch'
import { driftTrack, MIN_DRIFT_SECONDS, sprint } from '@/domain/race/driftLayouts'
import { splitStage } from '../../fixtures/splitStage'

const common = { car: 'blue', settings: { laps: 1, lighting: 'day', weather: 'clear' } } as const
const raceScope: CupLineSearchScope = { ...common, driftSeconds: null, index: 0, track: splitStage() }
const driftScope: CupLineSearchScope = { ...common, driftSeconds: sprint.seconds, index: 1, track: driftTrack(sprint) }

function deserialize(batch: CupLineBatch) {
  const decoded: unknown = JSON.parse(JSON.stringify(batch.checkpoint))
  if (!isCupLineCheckpoint(decoded)) throw new Error('Checkpoint did not survive JSON serialization')
  return decoded
}

it.each([['Race', raceScope], ['Drift', driftScope]] as const)(
  'resumes %s across serialized boundaries with the same full result and legacy 192-attempt witness',
  (_kind, scope) => {
    const first = searchCupLineBatch(scope, 7)
    const second = searchCupLineBatch(scope, 104, deserialize(first))
    const resumed = searchCupLineBatch(scope, REFERENCE_ATTEMPTS - second.attempts, deserialize(second))
    const uninterrupted = searchCupLineBatch(scope, REFERENCE_ATTEMPTS)
    expect(resumed).toEqual(uninterrupted)
    expect(resumed.best).not.toBeNull()
    expect(resumed.best).toEqual(mixedLine(scope, REFERENCE_ATTEMPTS, () => undefined))
    expect(getCupLineBest(scope, deserialize(resumed))).toEqual(resumed.best)
    expect(resumed.quality.attempts).toBe(REFERENCE_ATTEMPTS)
    expect(resumed.convergence.lastGainAttempt).toBeGreaterThan(0)
    expect(resumed.convergence.recentGain).toBeGreaterThanOrEqual(0)
  }, 20_000,
)

it('extends a failed reference on the same optimizer state and keeps the unsuccessful evidence', () => {
  const course = { ...sprint, points: sprint.points.map(point => ({ ...point, x: point.x * 4, y: point.y * 4 })) }
  const scope = { ...driftScope, track: driftTrack(course), driftSeconds: MIN_DRIFT_SECONDS }
  const progress: [number, number, number | null][] = []
  const reference = searchCupLineReference(scope, (...entry) => progress.push(entry))
  expect(reference).toMatchObject({
    attempts: MAX_REFERENCE_ATTEMPTS, best: null,
    convergence: { lastGainAttempt: null, recentGain: null }, quality: { attempts: MAX_REFERENCE_ATTEMPTS, finishes: 0 },
  })
  expect(reference).toEqual(searchCupLineBatch(scope, MAX_REFERENCE_ATTEMPTS))
  expect(progress[REFERENCE_ATTEMPTS - 1]).toEqual([REFERENCE_ATTEMPTS, REFERENCE_ATTEMPTS, null])
  expect(progress[REFERENCE_ATTEMPTS]).toEqual([REFERENCE_ATTEMPTS + 1, MAX_REFERENCE_ATTEMPTS, null])
  expect(progress.at(-1)).toEqual([MAX_REFERENCE_ATTEMPTS, MAX_REFERENCE_ATTEMPTS, null])
}, 15_000)

it('rejects changed checkpoint counts, the wrong mode, and requests past the budget', () => {
  const batch = searchCupLineBatch(raceScope, 1)
  expect(isCupLineCheckpoint({ ...batch.checkpoint, attempts: 2 })).toBe(false)
  expect(() => searchCupLineBatch(driftScope, 1, batch.checkpoint)).toThrow('Unexpected Cup round')
  expect(() => searchCupLineBatch(raceScope, MAX_LINE_ATTEMPTS, batch.checkpoint)).toThrow(RangeError)
})

it('replays the same Drift points and chain across a restart during sector retries', () => {
  const cut = MAX_REFERENCE_ATTEMPTS + 15
  const first = searchCupLineBatch(driftScope, cut)
  const resumed = searchCupLineBatch(driftScope, 24, deserialize(first))
  const whole = searchCupLineBatch(driftScope, cut + 24)
  expect(resumed).toEqual(whole)
  expect(getCupLineBest(driftScope, deserialize(resumed))).toEqual(resumed.best)
}, 30_000)

it('shares the initial search and retains the stronger whole run across strategy boundaries', () => {
  const initial = optimizeLines(driftScope, MAX_LINE_ATTEMPTS)
  expect(initial.quality.attempts).toBe(MAX_REFERENCE_ATTEMPTS)
  expect(initial.sectors).toBe(initial.whole)
  const whole = optimizeLines(driftScope, MAX_LINE_ATTEMPTS, initial)
  expect(whole.quality.attempts).toBe(MAX_LINE_ATTEMPTS)
  const cut = optimizeLines(driftScope, 79, whole)
  const decoded: unknown = JSON.parse(JSON.stringify(cut))
  if (!isCupOptimization(decoded)) throw new Error('Failed to restore both trajectories')
  expect(isCupOptimization({ ...cut, sectors: undefined })).toBe(false)
  const final = optimizeLines(driftScope, MAX_LINE_ATTEMPTS, decoded)
  expect(final.quality.attempts).toBe(CUP_SEARCH_BUDGET)
  expect(isCupOptimization(final)).toBe(true)
  const line = optimizedLine(driftScope, final)
  expect(line?.driftPoints).toEqual(Math.max(whole.convergence.values.at(-1) ?? 0, final.sectors?.convergence.values.at(-1) ?? 0))
  expect(line?.driftPoints).toEqual(final.convergence.values.at(-1))
  expect(() => optimizeLines(driftScope, 1, final)).toThrow(RangeError)
}, 60_000)
