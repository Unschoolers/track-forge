const TIME_DECIMALS = 3
const display = seconds => Number.isFinite(seconds) ? seconds.toFixed(TIME_DECIMALS) : '—'

function incident(run) {
  const issue = run.issues[0]
  if (issue) return `${issue.vehicle} ${issue.code} @ ${issue.pathIndex}`
  if (run.status !== 'finished') return run.status
  if (!run.timingValid) return 'incomplete timing'
  return run.clean ? '' : 'field recovery'
}

function splitSummary(run) {
  const loss = run.losses[0]
  if (!loss) return {}
  return {
    lap: loss.lap + 1, toGate: loss.gate, lost: display(loss.lossSeconds),
    brakeDelta: display(loss.brakingDelta), iceDelta: display(loss.iceDelta), grassDelta: display(loss.grassDelta),
  }
}

function printGroup(group) {
  const label = group.reference ? `gaps to ${group.reference.car}` : 'insufficient clean cars'
  console.log(`\n${group.id} · ${label}`)
  console.table(group.runs.map(run => ({
    car: run.car, seconds: display(run.seconds), gap: display(run.gapSeconds),
    issue: incident(run), ...splitSummary(run),
  })))
}

export function printBalance(report) {
  console.log(`${report.name} · ${report.difficulty} · ${report.laps} lap(s) · ${report.fingerprint}`)
  for (const warning of report.warnings) console.log(`Warning — ${warning}`)
  console.log('Recorded players · speed/acceleration/handling/braking/offroad · gaps use clean laps only')
  console.table(report.recorded.runs.map(run => ({
    car: run.car, seconds: display(run.seconds), gap: display(run.gapSeconds), build: run.build,
    resets: run.manualResets, recoveries: run.recoveries, ...splitSummary(run),
  })))
  console.log(`Simulation · ${report.simulation.revision} · seed ${report.simulation.seed} · grid ${report.simulation.gridPositions}`)
  const complete = report.groups.filter(group => group.playerTuning && group.cleanCount === group.runs.length)
  console.log('Shared setups with four clean runs', complete.map(group => group.id).join(', ') || 'none')
  console.log('Largest sector loss and time differences in seconds. Player setups use automated controls.')
  if (report.repeatedIssues.length) {
    console.log('Repeated simulation issues by road sample index')
    console.table(report.repeatedIssues.map(entry => ({ ...entry, cars: entry.cars.join(', ') })))
  }
  for (const group of report.groups) printGroup(group)
  if (report.setupEffects.length) {
    console.log('\nClean setup gains over factory in seconds · positive is faster')
    console.table(report.setupEffects.map(row => ({ ...row, gainSeconds: display(row.gainSeconds) })))
  }
}
