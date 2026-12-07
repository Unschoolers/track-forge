import { readFileSync, writeFileSync } from 'node:fs'
const read = name => JSON.parse(readFileSync('qa/results/race-overlap/' + name + '.json', 'utf8'))
const baseline = read('baseline')
const candidate = read('candidate')
const identity = m => JSON.stringify([m.file, m.location, m.mutator, m.replacement])
function index(report) {
  const map = new Map(report.mutants.map(m => [identity(m), m]))
  if (map.size !== report.mutants.length) throw Error('Duplicate mutant identity')
  return map
}
if (baseline.suite !== candidate.suite || JSON.stringify(baseline.sources) !== JSON.stringify(candidate.sources)) throw Error('Scope mismatch')
const before = index(baseline)
const after = index(candidate)
if (before.size !== after.size || [...before.keys()].some(key => !after.has(key))) throw Error('Mutant inventory changed')
const lost = [...before].filter(([key, m]) => m.status === 'Killed' && after.get(key).status !== 'Killed').map(([key, m]) => ({ ...m, candidateStatus: after.get(key).status }))
const gained = [...after].filter(([key, m]) => m.status === 'Killed' && before.get(key).status !== 'Killed').map(([, m]) => m)
const timeouts = [...before.values(), ...after.values()].filter(m => m.status === 'Timeout')
const count = report => report.tests.length
const summary = { baseline: baseline.counts, candidate: candidate.counts, testCountBefore: count(baseline), testCountAfter: count(candidate), lost, gained, timeouts }
writeFileSync('qa/results/race-overlap/comparison.json', JSON.stringify(summary, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
if (count(baseline) - count(candidate) !== 2) throw Error('Unexpected test count reduction')
if (lost.length || timeouts.length) throw Error('Mutation equivalence not established')
