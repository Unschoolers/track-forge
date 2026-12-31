// @vitest-environment node
import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import { sprint } from '@/domain/race/driftLayouts'
import { sampleDriftBuilds } from '../../qa/lanes/driftBuildSearch'
import { measureDriftBuilds, PEDALS, simulateDriftReference } from '../../qa/lanes/driftReference'
import { findPeaks, pickSetups, shortlistBuilds, summarizeValidation } from '../../qa/lanes/driftTuningSelection'
import { driftReferencePresets } from '../../qa/optimization/driftReferenceReport'
import { buildDriftTuningStudy, driftPanels } from '../../qa/optimization/driftTuningStudy'

const stock = DEFAULT_DRIFT_BUILD
const strong = { steering: 6, rearGrip: 4, power: 7, braking: 3 }
const agile = { steering: 8, rearGrip: 3, power: 6, braking: 3 }
function row(build: DriftBuild, score: number) {
  return { build, manual: [score, score, score], auto: [score, score, score] }
}

it('weights failed attempts as zero and counts each driver at most once across pedals', () => {
  const result = { build: stock, manual: [10, 4, 0], auto: [10, 0, 0] }
  expect(summarizeValidation(result)).toMatchObject({ scoring: 3, profiles: 2, trials: 6, mean: 4, cleanMedian: null })
  expect(pickSetups([[result]]).locked).toBeNull()
  expect(() => summarizeValidation({ ...result, manual: [] })).toThrow('paired')
})

it('keeps stock and weighs tracks evenly despite different point scales', () => {
  const a = [row(stock, 100), row(strong, 80), row(agile, 0)]
  const b = [row(stock, 0), row(strong, 800), row(agile, 1000)]
  expect(shortlistBuilds([a, b])).toEqual([stock, strong, agile])
  const picks = pickSetups([a, b])
  expect(picks.locked).toEqual(strong)
  expect(picks.specialists.map(pick => pick.specialist)).toEqual([stock, agile])
  expect(pickSetups([a, b.map(({ build }) => row(build, 0))]).locked).toBeNull()
  expect(() => pickSetups([a, b.toReversed()])).toThrow('misaligned')
})

it('gives overlooked setups a second chance on the search drivers', () => {
  const rows = sampleDriftBuilds(500).map((build, index) => row(build, index + 1))
  const selected = shortlistBuilds([rows])
  expect(selected).toHaveLength(320)
  expect(selected).toContainEqual(rows[1]?.build)
  expect(selected).toContainEqual(rows.at(-1)?.build)
})

it('scores pedal specialists independently and separates best single runs from recommendations', () => {
  const rows = [
    { ...row(strong, 100), auto: [0, 0, 0] },
    { ...row(agile, 120), manual: [0, 0, 0] },
    { ...row(stock, 0), manual: [0, 0, 900] },
  ]
  expect(pickSetups([rows]).specialists).toEqual([{ specialist: agile, manual: strong, auto: agile }])
  expect(findPeaks([{ names: ['a', 'b', 'c'], rows }]).manual).toMatchObject({ build: stock, driver: 'c', points: 900 })
})

it.each(CAR_IDS)('screening agrees with complete trials on both courses for %s', car => {
  for (const { layout } of driftReferencePresets) {
    const rows = measureDriftBuilds(layout, car, [stock, strong])
    for (const result of rows) {
      const { profiles } = simulateDriftReference(layout, car, result.build)
      for (const mode of PEDALS) {
        expect(result[mode]).toEqual(profiles.filter(p => p.pedals === mode).map(p =>
          p.status === 'finished' && !p.detachedTicks && !p.outOfBoundsTicks ? p.points : 0))
      }
    }
  }
})

it('freezes picks before validation, deduplicates retests and checks geometry before using traces', async () => {
  const course = { id: 'sprint', name: 'Modified', layout: { ...sprint, seconds: sprint.seconds + 1 } }
  const report = await buildDriftTuningStudy([...driftReferencePresets, course], 'test', async (_layout, _car, panel, builds) =>
    builds.map((build, index) => {
      const score = panel === 'validation' ? 900 - index : 10 + index
      const points = driftPanels[panel].map(() => score)
      return { build, manual: points, auto: points }
    }), 2)
  expect(report.cars.map(c => c.car)).toEqual(CAR_IDS)
  const fixed = driftPanels.sprint.length + driftPanels.circuit.length
  const panels = driftPanels.screen.length + driftPanels.search.length + driftPanels.validation.length
  expect(report.trials).toBe(CAR_IDS.length * 2 * PEDALS.length * (panels * 3 + fixed))
  for (const car of report.cars) {
    expect(car.courses.map(c => c.fixedPanel)).toEqual(['sprint', 'circuit', null])
    expect(car.courses[0]?.validation.specialist?.mean).toBe(899)
    expect(car.courses[0]?.validation.stock?.mean).toBe(900)
    expect(car.courses[0]?.peaks.auto?.points).toBe(11)
  }
})
