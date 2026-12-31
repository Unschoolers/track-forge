// @vitest-environment node
import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import {
  createDriftBuild, DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_BUDGET, type DriftBuild,
} from '@/domain/race/driftBuild'
import { circuit, road, sprint } from '@/domain/race/driftLayouts'
import { type DriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { adaptiveCircuitControls, circuitTraces, type DriftControls, sprintTraces } from './driftGarageInputs'

const BENCHMARK_TIMEOUT_MS = 60_000
const setups = [
  DEFAULT_DRIFT_BUILD,
  ...DRIFT_ATTRIBUTES.flatMap(from => DRIFT_ATTRIBUTES.filter(to => from !== to).map(to =>
    createDriftBuild({ ...DEFAULT_DRIFT_BUILD, [from]: 1, [to]: 9 }))),
  // Also sample previously investigated multi-axis allocations at the same budget.
  createDriftBuild({ steering: 7, rearGrip: 2, power: 5, braking: 6 }),
  createDriftBuild({ steering: 1, rearGrip: 8, power: 10, braking: 1 }),
  createDriftBuild({ steering: 5, rearGrip: 1, power: 4, braking: 10 }),
  createDriftBuild({ steering: 9, rearGrip: 1, power: 1, braking: 9 }),
]

function replay(initial: DriftRun, controls: DriftControls) {
  const nextInput = controls.begin()
  let run = initial
  let outOfBoundsTicks = 0
  let detachedTicks = 0
  while (run.status === 'driving') {
    run = stepDriftRun(run, nextInput(run))
    outOfBoundsTicks += Number(!run.progress.inBounds)
    detachedTicks += Number(!run.progress.attached)
  }

  const { x, y, vx, vy, angle } = run.driver
  if (![x, y, vx, vy, angle, run.score.banked, run.progress.distance].every(Number.isFinite)) {
    throw new Error(`Non-finite Drift state under ${controls.name} controls`)
  }
  const clean = run.status === 'finished' && outOfBoundsTicks === 0 && detachedTicks === 0
  return {
    status: run.status,
    gates: run.progress.gate,
    cleanFinish: clean ? {
      controls: controls.name,
      points: run.score.banked,
      ticks: run.ticks - 1 + (run.progress.finishFraction ?? 1),
    } : null,
  }
}

type Attempt = ReturnType<typeof replay>
type CleanFinish = NonNullable<Attempt['cleanFinish']>

function compareFinishes(a: CleanFinish, b: CleanFinish): number {
  return b.points - a.points || a.ticks - b.ticks
}

function reportBuild(build: DriftBuild, attempts: readonly Attempt[], baseline: readonly Attempt[]) {
  const clean = attempts.flatMap(run => run.cleanFinish ?? []).sort(compareFinishes)
  const deltas = attempts.flatMap(({ cleanFinish }, index) => {
    const reference = baseline[index]?.cleanFinish
    return cleanFinish && reference ? [cleanFinish.points - reference.points] : []
  })
  return {
    build,
    cleanFinishes: clean.length,
    dirtyFinishes: attempts.filter(run => run.status === 'finished' && !run.cleanFinish).length,
    dnfs: attempts.filter(run => run.status === 'dnf').length,
    furthestGate: Math.max(...attempts.map(run => run.gates)),
    bestCleanFinish: clean[0] ?? null,
    matchedCleanScoreDelta: deltas.length === 0 ? null : {
      pairs: deltas.length, min: Math.min(...deltas), max: Math.max(...deltas),
    },
  }
}

it.each([
  { name: 'Sprint', layout: sprint, controlType: 'fixed', controls: sprintTraces, needsAllFinishes: true },
  { name: 'Circuit', layout: circuit, controlType: 'fixed', controls: circuitTraces, needsAllFinishes: false },
  { name: 'Circuit', layout: circuit, controlType: 'adaptive', controls: adaptiveCircuitControls, needsAllFinishes: true },
])('compares $controlType full-course Drift controls on $name', ({ name, layout, controlType, controls, needsAllFinishes }) => {
  const path = road(layout)
  for (const build of setups) {
    expect(DRIFT_ATTRIBUTES.reduce((sum, axis) => sum + build[axis], 0)).toBe(DRIFT_BUDGET)
  }

  const cars = []
  for (const car of CAR_IDS) {
    const baseline = startDriftRun(path, car, layout.laps, layout.seconds)
    const reference = controls.map(policy => replay(baseline, policy))
    const builds = setups.map(build => {
      const run = startDriftRun(path, car, layout.laps, layout.seconds, { build })
      const attempts = controls.map(policy => replay(run, policy))
      if (build === DEFAULT_DRIFT_BUILD) expect(attempts).toEqual(reference)
      return reportBuild(build, attempts, reference)
    })
    cars.push({ car, builds })
  }

  console.log(`DRIFT_GARAGE ${JSON.stringify({ layout: name, controlType, controls: controls.map(policy => policy.name), cars })}`)
  for (const { car, builds } of cars) {
    if (needsAllFinishes) expect(builds.some(result => (result.bestCleanFinish?.points ?? 0) > 0), car).toBe(true)
    if (needsAllFinishes || car === 'blue') expect(builds[0]?.cleanFinishes, car).toBeGreaterThan(0)
  }
}, BENCHMARK_TIMEOUT_MS)
