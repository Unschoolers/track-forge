import { CAR_IDS, type CarId } from '@/domain/carId'
import { DEFAULT_DRIFT_BUILD, type DriftBuild } from '@/domain/race/driftBuild'
import type { Layout } from '@/domain/race/driftLayouts'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { sampleDriftBuilds } from '../lanes/driftBuildSearch'
import { adaptiveDriftControls, circuitTraces, type DriftControls, sprintTraces } from '../lanes/driftGarageInputs'
import { type DriftMeasurement, MIN_DRIFT_REFERENCE_PROFILES, PEDALS } from '../lanes/driftReference'
import { searchProfiles, validationProfiles } from '../lanes/driftSearchProfiles'
import { buildKey, findPeaks, pickSetups, shortlistBuilds, summarizeValidation } from '../lanes/driftTuningSelection'
import { driftReferenceCourseFingerprint, driftReferencePresets, type ReferenceCourse } from './driftReferenceReport'

export const driftPanels = {
  screen: adaptiveDriftControls, search: searchProfiles, validation: validationProfiles,
  sprint: sprintTraces, circuit: circuitTraces,
}
type Panel = keyof typeof driftPanels
type Measure = (layout: Layout, car: CarId, panel: Panel, builds: readonly DriftBuild[]) => Promise<DriftMeasurement[]>

function names(drivers: readonly DriftControls[]) {
  return drivers.map(driver => driver.name)
}

function fixedPanel(layout: Layout) {
  const key = driftReferenceCourseFingerprint(layout)
  return driftReferencePresets.find(course => driftReferenceCourseFingerprint(course.layout) === key)?.id
}

function trialCounter(measure: Measure) {
  let trials = 0
  const run: Measure = async (layout, car, panel, builds) => {
    const rows = await measure(layout, car, panel, builds)
    const width = driftPanels[panel].length
    if (rows.length !== builds.length) throw new Error('Missing Drift simulations')
    for (const [index, build] of builds.entries()) {
      const row = rows[index]
      if (!row || buildKey(row.build) !== buildKey(build) || row.auto.length !== width || row.manual.length !== width) {
        throw new Error('Drift simulation returned an unexpected build or profile count')
      }
    }
    trials += rows.length * width * PEDALS.length
    return rows
  }
  return { run, count: () => trials }
}

async function validateSetups(layout: Layout, car: CarId, run: Measure,
  picks: ReturnType<typeof pickSetups>['specialists'][number], locked: DriftBuild | null) {
  const builds = new Map<string, DriftBuild>()
  for (const build of [DEFAULT_DRIFT_BUILD, locked, picks.specialist, picks.auto, picks.manual]) {
    if (build) builds.set(buildKey(build), build)
  }
  const results = await run(layout, car, 'validation', [...builds.values()])
  const scores = new Map(results.map(row => [buildKey(row.build), summarizeValidation(row)]))
  const lookup = (build: DriftBuild | null) => {
    if (!build) return null
    const result = scores.get(buildKey(build))
    if (!result) throw new Error('Missing validation scores')
    return result
  }
  return {
    stock: lookup(DEFAULT_DRIFT_BUILD), locked: lookup(locked), specialist: lookup(picks.specialist),
    autoSpecialist: lookup(picks.auto), manualSpecialist: lookup(picks.manual),
  }
}

// Fixed input sequences are meaningful only on their exact preset. Use them for best runs
// but keep them out of both driver-based ranking and independent validation.
async function measurePeaks(layout: Layout, car: CarId, run: Measure, screen: DriftMeasurement[], search: DriftMeasurement[]) {
  const panels = [{ names: names(driftPanels.screen), rows: screen }, { names: names(driftPanels.search), rows: search }]
  const panel = fixedPanel(layout)
  if (panel) {
    const rows = await run(layout, car, panel, screen.map(row => row.build))
    panels.push({ names: names(driftPanels[panel]), rows })
  }
  const stock = buildKey(DEFAULT_DRIFT_BUILD)
  const stockPeaks = findPeaks(panels.map(({ names, rows }) => ({ names, rows: rows.filter(row => buildKey(row.build) === stock) })))
  return { stockPeaks, peaks: findPeaks(panels) }
}

async function studyCar(car: CarId, courses: readonly ReferenceCourse[], builds: DriftBuild[], run: Measure) {
  const screen = []
  for (const { layout } of courses) screen.push(await run(layout, car, 'screen', builds))
  const finalists = shortlistBuilds(screen)
  const search = []
  for (const { layout } of courses) search.push(await run(layout, car, 'search', finalists))
  const { locked, specialists } = pickSetups(search)
  const reports = []
  for (const [index, { layout, ...course }] of courses.entries()) {
    const picks = specialists[index]
    const first = screen[index]
    const second = search[index]
    if (!picks || !first || !second) throw new Error('Missing Drift course results')
    reports.push({
      ...course, fingerprint: driftReferenceCourseFingerprint(layout), fixedPanel: fixedPanel(layout) ?? null,
      routeKind: layout.routeKind, laps: layout.laps, seconds: layout.seconds,
      validation: await validateSetups(layout, car, run, picks, locked),
      ...await measurePeaks(layout, car, run, first, second),
    })
  }
  return { car, finalists: finalists.length, locked, courses: reports }
}

export async function buildDriftTuningStudy(courses: readonly ReferenceCourse[], revision: string, measure: Measure, count?: number) {
  if (!courses.length) throw new Error('No Drift courses to compare')
  const builds = sampleDriftBuilds(count)
  const counter = trialCounter(measure)
  const cars = []
  for (const car of CAR_IDS) cars.push(await studyCar(car, courses, builds, counter.run))
  return {
    version: 1, revision, tickSeconds: RACE_TICK_SECONDS, trials: counter.count(), buildsPerCar: builds.length,
    minProfiles: MIN_DRIFT_REFERENCE_PROFILES, drivers: Object.fromEntries(
      Object.entries(driftPanels).map(([panel, drivers]) => [panel, names(drivers)])),
    scoring: 'Only clean positive finishes score. Every other attempt contributes zero to the mean.',
    selection: 'Search mean for each course. Locked builds maximize mean share of each course best for that car.',
    validation: 'Fresh driver variations after selection. Points follow validation driver order. Peaks exclude validation.',
    cars,
  }
}
