import { DEFAULT_CARS, generateCandidates } from '../candidates.mjs'
import { assessCandidate, compareScores } from '../score.mjs'

/** A build includes exactly one physical perturbation (including stock). */
const buildKey = task => [task.car, task.playerPerturbation.attribute, task.playerPerturbation.delta].join('/')

export async function tunePlayerPilots({ pool, baselines, trials }) {
  if (!pool.baselineProfiles) throw new Error('Missing baseline profiles')
  const groups = new Map()
  for (const record of baselines) {
    const key = buildKey(record.task)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(record)
  }
  if (!groups.size) throw new Error('Missing player baseline trials')
  const available = Object.fromEntries(DEFAULT_CARS.map(car => [car,
    generateCandidates(car, pool.baselineProfiles[car], trials)]))
  const attemptedPerBuild = Math.min(...DEFAULT_CARS.map(car => available[car].length))
  if (!attemptedPerBuild) throw new Error('No equal pilot candidate budget')
  const records = []
  const selectedRecords = []
  const builds = await Promise.all([...groups.values()].map(async group => {
    const { car, playerPerturbation: perturbation } = group[0].task
    const calibration = group.filter(record => record.task.group === 'calibration')
    const holdout = group.filter(record => record.task.group === 'holdout')
    if (!calibration.length || !holdout.length || calibration.some(a => holdout.some(b =>
      a.task.scenarioId === b.task.scenarioId))) throw new Error('Pilot calibration and holdout must be nonempty and disjoint')
    async function measure(reference, candidate) {
      const task = { ...reference.task, candidateId: reference.task.candidateId + '-pilot-' + candidate.id,
        changes: candidate.changes }
      const result = await pool.submit(task)
      const record = { task, result }
      records.push(record)
      return record
    }
    const score = (references, measured, options) => assessCandidate(references.map((reference, i) =>
      [reference.result, measured[i].result]), options)
    const candidates = await Promise.all(available[car].slice(0, attemptedPerBuild).map(async candidate => {
      const measured = await Promise.all(calibration.map(reference => measure(reference, candidate)))
      return { ...candidate, score: score(calibration, measured), measured }
    }))
    const winner = candidates.filter(candidate => candidate.score.eligible)
      .sort((a, b) => compareScores(a.score, b.score))[0]
    const validation = winner ? await Promise.all(holdout.map(reference => measure(reference, winner))) : holdout
    selectedRecords.push(...(winner?.measured ?? calibration), ...validation)
    // A failed holdout is visible and never changes the calibration winner.
    const publicCandidate = ({ measured: _measured, ...candidate }) => candidate
    const errorCounts = items => {
      const counts = {}
      for (const { result } of items) for (const event of result.events) {
        if (event.severity === 'error') counts[event.code] = (counts[event.code] ?? 0) + 1
      }
      return counts
    }
    return { car, perturbation, selected: winner ? publicCandidate(winner) : null,
      candidates: candidates.map(publicCandidate),
      holdout: score(holdout, validation, { requireBenefit: false }),
      errors: { baseline: errorCounts(group), selected: errorCounts([...(winner?.measured ?? calibration), ...validation]) },
      pathJumpExamples: [...(winner?.measured ?? calibration), ...validation].flatMap(({ task, result }) =>
        result.events.filter(event => event.code === 'path-jump').slice(0, 1).map(event => ({
          scenario: task.scenarioId, time: event.event_time, detail: event.detail,
        }))) }
  }))
  return { attemptedPerBuild, records, selectedRecords, builds }
}
