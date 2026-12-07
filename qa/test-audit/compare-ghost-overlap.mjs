import { readFileSync, writeFileSync } from 'node:fs'

const root = 'qa/results/ghost-overlap'
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const baseline = read(root + '/baseline.json')
const candidate = read(root + '/candidate.json')
const identity = mutant => JSON.stringify([mutant.file, mutant.location, mutant.mutator, mutant.replacement])
function index(report) {
  const result = new Map()
  for (const mutant of report.mutants) {
    const key = identity(mutant)
    if (result.has(key)) throw new Error('Duplicate mutant identity: ' + key)
    result.set(key, mutant)
  }
  return result
}
if (JSON.stringify(baseline.sources) !== JSON.stringify(candidate.sources)) throw new Error('Source scopes differ')
const before = index(baseline)
const after = index(candidate)
if (before.size !== after.size || [...before.keys()].some(key => !after.has(key))) throw new Error('Mutation inventories differ')
const losses = []
const uncertainties = []
let preserved = 0
for (const [key, old] of before) {
  const next = after.get(key)
  if (old.status === 'Killed') {
    if (next.status === 'Killed') preserved++
    else losses.push({ ...old, candidateStatus: next.status })
  }
  if (old.status === 'Timeout' || next.status === 'Timeout') uncertainties.push({ key, before: old.status, after: next.status })
}
const removed = baseline.tests.filter(test => test.file.endsWith('/arcadeGhostRace.test.ts') && test.name.includes('records five-minute runs within the replay budget'))
if (removed.length !== 1 || candidate.tests.some(test => test.file.endsWith('/arcadeGhostRace.test.ts') && test.name.includes('records five-minute runs within the replay budget'))) throw new Error('Unexpected removed test inventory')
const report = { sources: baseline.sources, mutants: before.size, preserved, losses, uncertainties, removed }
writeFileSync(root + '/comparison.json', JSON.stringify(report, null, 2) + '\n')
console.log(JSON.stringify({ sources: report.sources, mutants: report.mutants, preserved, lost: losses.length, uncertain: uncertainties.length, removed }))
if (losses.length || uncertainties.length) throw new Error('Unverified equivalence: retain the original regression')
