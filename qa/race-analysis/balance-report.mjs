import { DEFAULT_CARS } from '../optimization/candidates.mjs'

const SECTOR_SUM_TOLERANCE = 1e-6
const attributes = ['speed', 'acceleration', 'handling', 'braking', 'offroad']

export function buildKey(tuning) {
  // Validate the shape before deduplication. The engine owns revision, range and budget checks.
  const { revision, allocation } = tuning
  if (typeof revision !== 'string' || !allocation || Object.keys(allocation).length !== attributes.length ||
      !attributes.every(key => Number.isInteger(allocation[key]))) throw new Error('Invalid recorded garage build')
  return [revision, ...attributes.map(key => allocation[key])].join('/')
}

/** Each unique upload setup runs once per car. Never let an extra replay weight a build twice. */
export function balanceGroups(recordings) {
  const builds = new Map()
  for (const { playerTuning } of recordings) {
    if (playerTuning) builds.set(buildKey(playerTuning), playerTuning)
  }
  return [
    { id: 'solo-ai', options: {} },
    { id: 'traffic-ai', options: { mode: 'traffic' } },
    { id: 'factory', options: { playerPerturbation: { attribute: 'speed', delta: 0 } } },
    ...Array.from(builds, ([id, playerTuning]) => ({ id, options: { playerTuning } })),
  ]
}

function trialIncidents(result) {
  return result.events.filter(event => event.severity === 'error' || event.code === 'recovery')
    .map(event => ({
      vehicle: event.vehicle_id, code: event.code, time: event.event_time,
      pathIndex: event.path_index, detail: event.detail,
    }))
}

function timingMatches(sectors, reference) {
  return sectors.length === reference.length && sectors.every((sector, index) =>
    sector.gate === reference[index].gate && sector.lap === reference[index].lap &&
    Number.isFinite(sector.seconds) && sector.seconds > 0)
}

/** Include traffic incidents on any slot. A fast finish can't hide a stranded rival. */
export function trialSummary(result, task, reference) {
  const focus = result.rows.find(row => row.vehicle_id === result.focusVehicleId)
  if (!focus || focus.car_type !== task.car) throw new Error('Unmatched balance trial')
  const issues = trialIncidents(result)
  const field = result.rows.map(row => ({
    id: row.vehicle_id, car: row.car_type, seconds: row.finished_seconds, recoveries: row.recoveries,
  }))
  const finished = field.every(row => Number.isFinite(row.seconds) && row.seconds > 0)
  const complete = focus.stopped_reason === 'finished' && finished
  const sectors = result.sectors
  const timingValid = complete && timingMatches(sectors, reference) &&
    Math.abs(sectors.reduce((sum, item) => sum + item.seconds, 0) - focus.finished_seconds) < SECTOR_SUM_TOLERANCE
  return {
    car: task.car, seconds: focus.finished_seconds, recoveries: focus.recoveries,
    status: focus.stopped_reason, timingValid, issues, field, sectors,
    clean: timingValid && !issues.length && field.every(row => row.recoveries === 0),
  }
}

function sectorDifferences(sectors, reference) {
  return sectors.map((item, i) => ({
    lap: item.lap, gate: item.gate, lossSeconds: item.seconds - reference[i].seconds,
    brakingDelta: item.brakingSeconds - reference[i].brakingSeconds,
    grassDelta: item.grassSeconds - reference[i].grassSeconds,
    iceDelta: item.iceSeconds - reference[i].iceSeconds,
  })).sort((a, b) => b.lossSeconds - a.lossSeconds)
}

/** Compare against one real clean lap, never a theoretical lap assembled from best splits. */
export function compareGroup(id, rows) {
  const clean = rows.filter(row => row.clean).sort((a, b) => a.seconds - b.seconds)
  const reference = clean[0]
  const comparable = new Set(clean.map(row => row.car)).size > 1
  const runs = rows.map(row => {
    if (!row.clean || !comparable) return { ...row, gapSeconds: null, losses: [] }
    return {
      ...row, gapSeconds: row.seconds - reference.seconds,
      losses: sectorDifferences(row.sectors, reference.sectors).filter(item => item.lossSeconds > 0),
    }
  })
  return {
    id, reference: comparable ? { car: reference.car, seconds: reference.seconds } : null,
    cleanCount: clean.length, runs,
  }
}

/** Only compare the same car and driver across the same course and grid. */
export function setupEffects(groups) {
  const factory = groups.find(group => group.id === 'factory')
  const builds = groups.filter(group => group.playerTuning)
  return DEFAULT_CARS.flatMap(car => {
    const stock = factory.runs.find(row => row.car === car)
    return builds.map(group => {
      const tuned = group.runs.find(row => row.car === car)
      const eligible = stock.clean && tuned.clean
      return { car, build: group.id, gainSeconds: eligible ? stock.seconds - tuned.seconds : null }
    })
  })
}

// Same 50-sample windows as the race stats command. Repeated ticks in one
// trial count once so a stranded car cannot dominate the ranking.
const ROAD_WINDOW = 50

export function repeatedIssues(groups) {
  const locations = new Map()
  for (const run of groups.flatMap(group => group.runs)) {
    for (const issue of run.issues) {
      if (!Number.isInteger(issue.pathIndex)) continue
      const from = Math.floor(issue.pathIndex / ROAD_WINDOW) * ROAD_WINDOW
      const key = [issue.code, from].join('/')
      const entry = locations.get(key) ?? {
        code: issue.code, from, to: from + ROAD_WINDOW - 1, runs: new Set(), cars: new Set(),
      }
      entry.runs.add(run)
      entry.cars.add(run.field.find(row => row.id === issue.vehicle).car)
      locations.set(key, entry)
    }
  }
  return Array.from(locations.values()).filter(entry => entry.runs.size > 1)
    .map(entry => ({ ...entry, runs: entry.runs.size, cars: [...entry.cars].sort() }))
    .sort((a, b) => b.runs - a.runs || a.from - b.from)
}
