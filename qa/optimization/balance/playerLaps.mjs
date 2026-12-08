import { DEFAULT_CARS } from '../candidates.mjs'

const ATTRIBUTES = ['speed', 'acceleration', 'handling', 'braking', 'offroad']
const VARIANTS = [{ attribute: 'speed', delta: 0 }, ...ATTRIBUTES.flatMap(attribute =>
  [-0.1, 0.1].map(delta => ({ attribute, delta })))]

/** Match each candidate with the player-input baseline, not with stock AI laps. */
export function playerLapTasks(calibration, holdouts, seed) {
  return [...calibration.map(scenario => ({ scenario, group: 'calibration' })),
    ...holdouts.map(scenario => ({ scenario, group: 'holdout' }))].flatMap(({ scenario, group }) =>
    DEFAULT_CARS.flatMap(car => VARIANTS.map(playerPerturbation => ({
      car, playerCar: car, focusRole: 'player', scenarioId: scenario.id, seed, group,
      candidateId: `player-${car}-${playerPerturbation.attribute}-${playerPerturbation.delta}`,
      difficulty: 'hard', mode: 'solo', policyKind: 'driving', changes: {}, playerPerturbation,
    }))))
}

function effectForVariant(comparisons, group, car, attribute, delta) {
  const rows = comparisons.filter(row => row.group === group && row.car === car &&
    row.perturbation.attribute === attribute && row.perturbation.delta === delta)
  if (!rows.length) return []
  const valid = rows.filter(row => row.eligible)
  // Equal scenario weight; never infer benefit from a selected subset.
  return [{ group, car, attribute, delta, trials: rows.length, eligible: valid.length,
    meanGainPercent: valid.length === rows.length ? valid.reduce((sum, row) => sum + row.gainPercent, 0) / rows.length : null }]
}

function effectsForCar(comparisons, group, car) {
  return ATTRIBUTES.flatMap(attribute => [-0.1, 0.1].flatMap(delta =>
    effectForVariant(comparisons, group, car, attribute, delta)))
}

function playerLapEffects(comparisons) {
  return ['calibration', 'holdout'].flatMap(group => DEFAULT_CARS.flatMap(car =>
    effectsForCar(comparisons, group, car)))
}

export function summarizePlayerLaps(runs) {
  const key = row => [row.group, row.scenarioId, row.car, row.seed].join('/')
  const baselines = new Map()
  const seen = new Set()
  const finished = row => row.status === 'finished' && Number.isFinite(row.seconds) && row.seconds > 0
  for (const row of runs) {
    const id = [key(row), row.perturbation.attribute, row.perturbation.delta].join('/')
    if (seen.has(id)) throw new Error(`Duplicate player lap ${id}`)
    if (!Array.isArray(row.nonRecoveryErrors)) throw new Error(`Missing error evidence for ${id}`)
    seen.add(id)
    if (row.perturbation.delta === 0) baselines.set(key(row), row)
  }
  const comparisons = runs.filter(row => row.perturbation.delta !== 0).map(row => {
    const baseline = baselines.get(key(row))
    if (!baseline || row.fingerprint !== baseline.fingerprint) throw new Error(`Missing matched baseline ${key(row)}`)
    const comparable = finished(row) && finished(baseline)
    const recoveryDelta = row.recoveries - baseline.recoveries
    return { ...row, baselineSeconds: baseline.seconds, baselineStatus: baseline.status,
      baselineRecoveries: baseline.recoveries, recoveryDelta,
      gainPercent: comparable ? 100 * (1 - row.seconds / baseline.seconds) : null,
      eligible: comparable && recoveryDelta <= 0 &&
        row.nonRecoveryErrors.length === 0 && baseline.nonRecoveryErrors.length === 0 }
  })
  if (comparisons.length !== baselines.size * (VARIANTS.length - 1))
    throw new Error('Incomplete player lap matrix')
  const effects = playerLapEffects(comparisons)
  return { schemaVersion: 3, brakingAxis: 'brakingTractionScale', pilot: 'hard-planner-player-pedals', baselines: [...baselines.values()],
    comparisons, effects, coverage: { runs: runs.length, finished: runs.filter(finished).length,
      eligibleComparisons: comparisons.filter(row => row.eligible).length, comparisons: comparisons.length } }
}
