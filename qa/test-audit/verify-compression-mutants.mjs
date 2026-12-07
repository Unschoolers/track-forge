import { readFileSync, writeFileSync } from 'node:fs'

const [baselinePath, candidatePath, planPath, outputPath] = process.argv.slice(2)
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const baseline = read(baselinePath)
const candidate = read(candidatePath)
const plan = read(planPath)
const identity = mutant => JSON.stringify([mutant.file, mutant.location, mutant.mutator, mutant.replacement])
function index(report) {
  const map = new Map(report.mutants.map(mutant => [identity(mutant), mutant]))
  if (map.size !== report.mutants.length) throw Error('Duplicate mutant identity')
  return map
}
if (baseline.suite !== candidate.suite || JSON.stringify(baseline.sources) !== JSON.stringify(candidate.sources)) throw Error('Scope mismatch')
const before = index(baseline)
const after = index(candidate)
if (before.size !== after.size || [...before.keys()].some(key => !after.has(key))) throw Error('Mutant inventory changed')
const lost = [...before].filter(([key, mutant]) => mutant.status === 'Killed' && after.get(key).status !== 'Killed')
  .map(([key, mutant]) => ({ ...mutant, candidateStatus: after.get(key).status }))
const gained = [...after].filter(([key, mutant]) => mutant.status === 'Killed' && before.get(key).status !== 'Killed').map(([, mutant]) => mutant)
const timeouts = [...before.values(), ...after.values()].filter(mutant => mutant.status === 'Timeout')
const summary = { sources: baseline.sources, baseline: baseline.counts, candidate: candidate.counts,
  testsBefore: baseline.tests.length, testsAfter: candidate.tests.length, lost, gained, timeouts }
writeFileSync(outputPath, JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify({ ...summary, lost: lost.slice(0, 10), timeouts: timeouts.slice(0, 10) }, null, 2))
if (baseline.tests.length - candidate.tests.length !== plan.selected.length) throw Error('Unexpected mutation test inventory delta')
if (lost.length || timeouts.length) throw Error('Fault portfolio equivalence not established')
