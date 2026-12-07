import { readFileSync, writeFileSync } from 'node:fs'

const read = path => JSON.parse(readFileSync(path, 'utf8'))
const baseline = read(process.argv[2])
const candidate = read(process.argv[3])
const identity = mutant => JSON.stringify([mutant.file, mutant.location, mutant.mutator, mutant.replacement])
const index = report => {
  const indexed = new Map(report.mutants.map(mutant => [identity(mutant), mutant]))
  if (indexed.size !== report.mutants.length) throw Error('Duplicate mutant identity')
  return indexed
}
if (baseline.suite !== candidate.suite || JSON.stringify(baseline.sources) !== JSON.stringify(candidate.sources)) {
  throw Error('Mutation scope mismatch')
}
const before = index(baseline)
const after = index(candidate)
if (before.size !== after.size || [...before.keys()].some(key => !after.has(key))) throw Error('Mutation identities differ')
const lost = [...before].filter(([key, mutant]) => mutant.status === 'Killed' && after.get(key).status !== 'Killed').map(([key, mutant]) => ({ ...mutant, candidateStatus: after.get(key).status }))
const gained = [...after].filter(([key, mutant]) => mutant.status === 'Killed' && before.get(key).status !== 'Killed').map(([, mutant]) => mutant)
const timeouts = [...before.values(), ...after.values()].filter(mutant => mutant.status === 'Timeout')
function summarize(report) {
  const files = new Map()
  for (const test of report.tests) {
    const file = test.file
    const count = files.get(file) ?? { cases: 0, covered: 0, killed: 0, unique: 0, sharedOnly: 0 }
    count.cases++
    if (test.covered) count.covered++
    if (test.killed) count.killed++
    if (test.uniqueKills) count.unique++
    else if (test.killed) count.sharedOnly++
    files.set(file, count)
  }
  return { mutants: report.counts, observations: report.countsByClass, files: Object.fromEntries(files) }
}
const previous = summarize(baseline)
const current = summarize(candidate)
const controller = 'tests/application/appController.test.ts'
const beforeController = previous.files[controller]
const afterController = current.files[controller]
if (!beforeController || !afterController) throw Error('Missing controller inventory')
const previouslyCovered = new Set(baseline.tests.filter(test => test.file === controller && test.covered).map(test => test.name))
const noLongerCovered = candidate.tests.filter(test => test.file === controller && !test.covered && previouslyCovered.has(test.name)).map(test => test.name)
const report = { before: previous, after: current, lost, gained, timeouts, noLongerCovered }
writeFileSync('qa/results/editor-isolation-comparison.json', JSON.stringify(report, null, 2) + '\n')
console.log('Baseline:', JSON.stringify(previous.observations))
console.log('Candidate:', JSON.stringify(current.observations))
console.log('AppController before:', JSON.stringify(beforeController))
console.log('AppController after:', JSON.stringify(afterController))
console.log('Previously covered controller cases now isolated:', noLongerCovered.length)
console.log('Lost killed mutants:', lost.length, 'Gained:', gained.length, 'Timeout observations:', timeouts.length)
for (const mutant of lost) console.log('Lost:', JSON.stringify(mutant))
for (const name of noLongerCovered) console.log('Isolated:', name)
if (lost.length || timeouts.length) throw Error('Equivalence not established; investigate losses or timeouts')
