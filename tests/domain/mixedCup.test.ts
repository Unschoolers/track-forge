import { expect, it } from 'vitest'
import { decodeCupLeaderboard, weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { decodeCupSnapshot, cupSnapshotRevisionPayload } from '@/domain/race/weeklyCupConfiguration'
import { cupDriftUsesCustomConditions, LINEUP_CUP_SCORING, scoredCupResult, decodeMixedCupCalibration, decodeMixedCupRoundResult, mixedCupBreakdown, mixedCupScore, MIXED_CUP_SCORING } from '@/domain/race/mixedCup'
import { circuit, driftTrack, sprint } from '@/domain/race/driftLayouts'
import { mixedDriftLayout } from '@/domain/race/mixedDriftLayout'
import { driftLineCourseKey } from '@/domain/race/driftLineEvidence'
import { decodeReplaySetup } from '@/domain/race/replayContract'

const calibration = { raceMicros: 20_000_000, driftPoints: 1000, driftSeconds: 60 }
const settings = { laps: 1, lighting: 'day', weather: 'clear' } as const
const cup = { ...weeklyCup(WEEKLY_CUP_START), trackIds: ['official-a', 'official-b'],
  scoring: MIXED_CUP_SCORING, calibration, roundSettings: [settings, settings] }

it('assigns equal contributions for equal ratios in either discipline, retaining gains above par', () => {
  expect(mixedCupBreakdown(calibration, 20_000_000, 1000)).toEqual({ race: 500000, drift: 500000, points: 1000000 })
  expect(mixedCupBreakdown(calibration, 25_000_000, 800)).toEqual({ race: 444444, drift: 444444, points: 888888 })
  expect(mixedCupScore(calibration, 10_000_000, 500)).toEqual(mixedCupScore(calibration, 40_000_000, 2000))
  expect(mixedCupScore(calibration, 20_000_000, 1001).timeMs).toBeLessThan(mixedCupScore(calibration, 20_000_000, 1000).timeMs)
  expect(mixedCupBreakdown(calibration, 1, 0).drift).toBe(0)
  expect(() => mixedCupScore(calibration, 1, -1)).toThrow()
})

it('binds both targets and the clock to two specific rounds and rejects cross-mode or malformed data', () => {
  expect(decodeCupSnapshot(cup)).toMatchObject({ calibration, scoring: MIXED_CUP_SCORING })
  const original = cupSnapshotRevisionPayload(cup)
  for (const field of ['raceMicros', 'driftPoints', 'driftSeconds'] as const) {
    const changed = { ...calibration, [field]: calibration[field] + 1 }
    expect(cupSnapshotRevisionPayload({ ...cup, calibration: changed })).not.toBe(original)
    expect(decodeMixedCupCalibration({ ...calibration, [field]: 0 })).toBeUndefined()
  }
  expect(decodeCupSnapshot({ ...cup, scoring: 'verified-v1' })).toBeUndefined()
  expect(decodeCupSnapshot({ ...cup, calibration: undefined })).toBeUndefined()
  expect(decodeCupSnapshot({ ...cup, trackIds: ['official-a'], roundSettings: [settings] })).toBeUndefined()
  expect(decodeMixedCupRoundResult({ kind: 'race', timeMicros: 2 }, 1)).toBeUndefined()
  expect(decodeMixedCupRoundResult({ kind: 'drift', score: 0 }, 1)).toEqual({ kind: 'drift', score: 0 })
})

it('keeps the private course geometry when freezing a sprint or circuit', () => {
  for (const layout of [sprint, circuit]) {
    const restored = mixedDriftLayout(driftTrack(layout), layout.laps, layout.seconds)
    expect(driftLineCourseKey(restored)).toBe(driftLineCourseKey(layout))
  }
})

it('accepts valid Drift clocks on any in-bounds stock round', () => {
  const context = { attemptId: '10000000-0000-0000-0000-000000000001', revision: 'a'.repeat(64), roundIndex: 1, lighting: 'day', weather: 'clear', driftSeconds: 45 }
  const setup = { car: 'blue', laps: 1, seed: 23, cup: context }
  expect(decodeReplaySetup(setup)).toEqual(setup)
  expect(decodeReplaySetup({ ...setup, cup: { ...context, roundIndex: 0 } })).toBeDefined()
  expect(decodeReplaySetup({ ...setup, cup: { ...context, roundIndex: 12 } })).toBeUndefined()
  expect(decodeReplaySetup({ ...setup, cup: { ...context, driftSeconds: 301 } })).toBeUndefined()
})

it('requires the mixed ranking marker and corresponding score on all board rows', () => {
  const entry = { name: 'One', car: 'blue', mine: false, points: 20, timeMs: 1000001, mixedPoints: 1000000 }
  const board = { entries: [entry], personalBest: null, ranking: MIXED_CUP_SCORING }
  expect(decodeCupLeaderboard(board)).toMatchObject(board)
  expect(decodeCupLeaderboard({ ...board, ranking: 'time-v1' })).toBeUndefined()
  expect(decodeCupLeaderboard({ ...board, entries: [{ ...entry, mixedPoints: 1 }] })).toBeUndefined()
})

const race = { kind: 'race', raceMicros: 31_000_000 } as const
const drift = { kind: 'drift', driftPoints: 1200, driftSeconds: 45 } as const

it('adds equal round contributions for single-discipline and unequal lineups through twelve rounds', () => {
  for (const rounds of [[race], [drift], [drift, drift, race], Array.from({ length: 12 }, () => race)]) {
    const targets = { rounds }
    const results = rounds.map(target => target.kind === 'race'
      ? { kind: target.kind, timeMicros: target.raceMicros } : { kind: target.kind, score: target.driftPoints })
    const { points, timeMs } = scoredCupResult(targets, results)
    expect(points).toBe(500_000 * rounds.length)
    expect(timeMs).toBe(12_000_001 - points)
    const entry = { name: 'One', car: 'blue', mine: false, points: 10 * rounds.length, timeMs, mixedPoints: points }
    const board = { entries: [entry], personalBest: null, ranking: LINEUP_CUP_SCORING }
    expect(decodeCupLeaderboard(board)).toMatchObject(board)
    expect(decodeCupLeaderboard({ ...board, ranking: MIXED_CUP_SCORING })).toBeUndefined()
    expect(() => scoredCupResult(targets, results.slice(1))).toThrow()
  }
})

it('binds ordered targets and rejects invalid versions, clocks, and result kinds', () => {
  const lineup = { ...cup, scoring: LINEUP_CUP_SCORING, calibration: { rounds: [drift, race] } }
  expect(decodeCupSnapshot(lineup)).toMatchObject(lineup)
  expect(cupSnapshotRevisionPayload(lineup)).not.toEqual(cupSnapshotRevisionPayload({ ...lineup, calibration: { rounds: [race, drift] } }))
  expect(decodeCupSnapshot({ ...lineup, scoring: MIXED_CUP_SCORING })).toBeUndefined()
  const night = { ...lineup, roundSettings: [{ ...settings, lighting: 'night', weather: 'snowstorm' }, settings] } as const
  expect(decodeCupSnapshot(night)).toMatchObject(night)
  expect(cupSnapshotRevisionPayload(night)).not.toEqual(cupSnapshotRevisionPayload(lineup))
  expect(cupDriftUsesCustomConditions(night.calibration, night.roundSettings)).toBe(true)
  expect(cupDriftUsesCustomConditions(lineup.calibration, lineup.roundSettings)).toBe(false)
  expect(cupDriftUsesCustomConditions(lineup.calibration, [settings, { ...settings, lighting: 'night' }])).toBe(false)
  expect(decodeCupSnapshot({ ...night, roundSettings: [{ ...settings, weather: 'fog' }, settings] })).toBeUndefined()
  expect(decodeCupSnapshot({ ...cup, roundSettings: [settings, { ...settings, lighting: 'night' }] })).toBeUndefined()
  for (const rounds of [[], [race], [drift, { ...race, driftPoints: 0 }], [race, { ...drift, driftSeconds: 9 }], Array(13).fill(race)])
    expect(decodeCupSnapshot({ ...lineup, calibration: { rounds } })).toBeUndefined()
  expect(() => scoredCupResult(lineup.calibration, [{ kind: 'race', timeMicros: 1 }, { kind: 'drift', score: 1 }])).toThrow()
})
