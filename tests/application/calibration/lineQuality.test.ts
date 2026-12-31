// @vitest-environment node
import { expect, it } from 'vitest'
import { discoverDriftLine } from '@/application/calibration/driftLineSearch'
import type { DriftControls } from '@/application/calibration/driftPilot'
import { createRaceLinePilot, type RaceLineRecovery, type RaceLineState } from '@/application/calibration/raceLinePilot'
import { discoverRaceLine, shortcutTracker } from '@/application/calibration/raceLineSearch'
import { asTrackId, type Track } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { sprint, street } from '@/domain/race/driftLayouts'
import { createLineQualityCollector, emptyLineQuality, isLineQuality, mergeLineQuality } from '@/domain/race/lineQuality'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { nearestPathPoint } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { sprintTraces } from '../../../qa/lanes/driftGarageInputs'

const stage: Track = {
  ...createStarterTrack(asTrackId('line-quality'), 1), name: 'Straight stage', routeKind: 'point-to-point',
  points: street(Array.from({ length: 10 }, (_, index) => ({ x: index * 160, y: 0 }))),
}

function supportedAt(state: RaceLineState, x: number, y: number): RaceLineState {
  const contact = nearestPathPoint(state.race.path, { x, y })
  if (!contact) throw new Error('Expected a road sample on the hairpin')
  const vehicle = {
    ...state.vehicle, x, y, pathIndex: contact.index, pathDistance: contact.point.distance,
    lastRoadContactIndex: contact.index, grounded: true,
  }
  return { ...state, vehicle, race: { ...state.race, vehicles: [vehicle] } }
}

function shortcutFixture() {
  const points = street([
    ...Array.from({ length: 6 }, (_, index) => ({ x: index * 160, y: 0 })),
    ...Array.from({ length: 6 }, (_, index) => ({ x: (5 - index) * 160, y: 210 })),
  ])
  const { initial } = createRaceLinePilot({ ...stage, name: 'Wide hairpin', points }, 'blue', 1)
  const before = supportedAt(initial, 320, 0)
  const vehicle = { ...before.vehicle, y: 105, currentSurface: 'grass' as const }
  const grass = { ...before, vehicle, race: { ...before.race, vehicles: [vehicle] } }
  return { before, grass, rejoined: supportedAt(initial, 320, 210) }
}

function driftDriver(name: string, steering: number, throttle: number): DriftControls {
  return { name, begin: () => () => ({ steering, throttle, braking: false }) }
}

it('merges location buckets across batches and counts a trajectory only once per bucket', () => {
  const first = createLineQualityCollector()
  first.record('invalid', 63, [
    { kind: 'missed-gate', gate: 2, fromPercent: 62, toPercent: 62 },
    { kind: 'missed-gate', gate: 2, fromPercent: 63, toPercent: 63 },
  ])
  first.record('duplicates', 63, [{ kind: 'missed-gate', gate: 2, fromPercent: 63, toPercent: 63 }])
  const second = createLineQualityCollector()
  second.record('invalid', 64, [{ kind: 'missed-gate', gate: 2, fromPercent: 64, toPercent: 64 }])
  second.record('cutoffs', 72)
  const combined = mergeLineQuality(first.summary(), second.summary())
  expect(combined).toEqual({
    attempts: 4, finishes: 0, cutoffs: 1, duplicates: 1, invalid: 2, furthestPercent: 72,
    evidence: [{ kind: 'missed-gate', gate: 2, fromPercent: 60, toPercent: 65, attempts: 2 }],
  })
  expect(mergeLineQuality(second.summary(), first.summary())).toEqual(combined)
  expect(mergeLineQuality(combined, emptyLineQuality())).toEqual(combined)
  expect(isLineQuality(combined)).toBe(true)
  expect(isLineQuality({ ...combined, attempts: 3 })).toBe(false)
  expect(isLineQuality({ ...combined, evidence: [...combined.evidence, ...combined.evidence] })).toBe(false)
})

it('records the Drift clock expiring even when no line scores or finishes', () => {
  const result = discoverDriftLine({ ...sprint, seconds: 10 }, 'blue', DEFAULT_DRIFT_BUILD, 'manual', {
    budget: 1, seeds: [driftDriver('stalled', 0, 0)],
  })
  expect(result.best).toBeNull()
  expect(result.quality).toEqual({
    attempts: 1, finishes: 0, cutoffs: 0, duplicates: 0, invalid: 1, furthestPercent: 0,
    evidence: [{ kind: 'timeout', fromPercent: 0, toPercent: 5, gate: 1, attempts: 1 }],
  })
})

it('locates repeated invalid Drift exits with two distinct steering inputs', () => {
  const result = discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', {
    budget: 2, seeds: [driftDriver('straight', 0, 1), driftDriver('near-straight', 0.001, 1)],
  })
  expect(result.best).toBeNull()
  expect(result.quality.invalid).toBe(2)
  expect(result.quality.furthestPercent).toBeGreaterThan(0)
  expect(result.quality.evidence).toContainEqual(expect.objectContaining({ kind: 'route-exit', attempts: 2 }))
})

it('counts Race optimizer cutoffs and proven duplicate edits separately from physical failures', () => {
  const result = discoverRaceLine(stage, 'blue', 1, 24)
  expect(result.best).not.toBeNull()
  const { quality } = result
  expect(quality.attempts).toBe(24)
  expect(quality.furthestPercent).toBe(100)
  expect(quality.cutoffs).toBeGreaterThan(0)
  expect(quality.duplicates).toBe(result.work.duplicateAttempts)
  expect(quality.duplicates).toBeGreaterThan(0)
  expect(quality.invalid).toBe(0)
  expect(quality.evidence).toEqual([])
})

it('locates a clean Drift finish with less than two seconds to spare in the final route bucket', () => {
  const options = { budget: 1, seeds: sprintTraces.filter(profile => profile.name === 'reference') }
  const baseline = discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', options)
  if (!baseline.best) throw new Error('The reference driver must score on the test sprint')
  const seconds = Math.floor(baseline.best.finishTicks * RACE_TICK_SECONDS) + 1
  const tight = discoverDriftLine({ ...sprint, seconds }, 'blue', DEFAULT_DRIFT_BUILD, 'manual', options)
  expect(tight.best).toEqual(baseline.best)
  expect(tight.quality.finishes).toBe(1)
  expect(tight.quality.evidence).toContainEqual({ kind: 'narrow-margin', fromPercent: 95, toPercent: 100, gate: 4, attempts: 1 })
  expect(isLineQuality(tight.quality)).toBe(true)
})

it('surfaces the actual Race solver recovery event without retaining the rejected tick', () => {
  const { initial, step } = createRaceLinePilot(stage, 'blue', 1)
  const vehicle = { ...initial.vehicle, stuckDuration: 2.5 }
  const race = { ...initial.race, elapsed: 2, vehicles: [vehicle] }
  const recoveries: RaceLineRecovery[] = []
  const controls = { steering: 0, throttle: 1, braking: false }
  expect(step({ ...initial, race, vehicle }, controls, initial.pilot, recovery => recoveries.push(recovery))).toBeNull()
  expect(recoveries).toEqual([expect.objectContaining({ type: 'vehicle-recovered', reason: 'off-road', pathIndex: 0 })])
})

it('records shortcut evidence after grounded motion across the hairpin rejoins a later road segment', () => {
  const { before, grass, rejoined } = shortcutFixture()
  const tracker = shortcutTracker(before)
  if (!tracker) throw new Error('Expected an eligible hairpin')
  tracker.observe(before, grass)
  expect(tracker.best()).toBeUndefined()
  tracker.observe(grass, rejoined)
  expect(tracker.best()).toEqual({ kind: 'possible-shortcut', fromPercent: 17, toPercent: 82 })
})

it('discards an excursion interrupted by airborne motion before rejoining', () => {
  const { before, grass, rejoined } = shortcutFixture()
  const tracker = shortcutTracker(before)
  if (!tracker) throw new Error('Expected an eligible hairpin')
  const airborne = { ...grass, vehicle: { ...grass.vehicle, grounded: false, y: 145 } }
  tracker.observe(before, grass)
  tracker.observe(grass, airborne)
  tracker.observe(airborne, rejoined)
  expect(tracker.best()).toBeUndefined()
})

it('omits shortcut detection for a course with an authored alternative arm', () => {
  const { before } = shortcutFixture()
  const { path } = before.race
  const split = { id: 'alternative', entryIndex: 20, exitIndex: 60, path }
  const course = { ...before, race: { ...before.race, path: { ...path, splits: [split] } } }
  expect(shortcutTracker(course)).toBeUndefined()
})
