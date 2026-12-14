import { readFileSync, writeFileSync } from 'node:fs'

const dir = 'qa/results/test-baseline'
const report = JSON.parse(readFileSync(dir + '/mutation.json', 'utf8'))
const sources = JSON.parse(process.env.BASELINE_SOURCES ?? '[]')
const suite = process.env.BASELINE_SUITE
const tests = new Map()
const testIds = new Map()
const counts = {}
const mutants = []
const normalize = path => path.replaceAll('\\', '/')
for (const [file, entry] of Object.entries(report.testFiles ?? {})) {
  for (const test of entry.tests) {
    const key = JSON.stringify([normalize(file), test.name, test.location ?? null])
    if (testIds.has(test.id) || tests.has(key)) throw new Error('Ambiguous test identity: ' + key)
    testIds.set(test.id, key)
    tests.set(key, { file: normalize(file), name: test.name, location: test.location ?? null, covered: 0, killed: 0, uniqueKills: 0 })
  }
}
if (!tests.size) throw new Error('Mutation report contains no test inventory')
function lookup(id) {
  const test = tests.get(testIds.get(id))
  if (!test) throw new Error('Unknown mutation test ID: ' + id)
  return test
}
function recordKills(killed, status) {
  for (const id of killed) {
    const test = lookup(id)
    test.killed++
    if (killed.length === 1 && status === 'Killed') test.uniqueKills++
  }
}
for (const [file, entry] of Object.entries(report.files)) {
  if (!sources.includes(normalize(file))) throw new Error('Unexpected mutated file: ' + file)
  for (const mutant of entry.mutants) {
    const covered = [...new Set(mutant.coveredBy ?? [])]
    const killed = [...new Set(mutant.killedBy ?? [])]
    if (['CompileError', 'RuntimeError'].includes(mutant.status) ||
        (mutant.status === 'Survived' && mutant.testsCompleted === 0 && (covered.length || mutant.static))) {
      throw new Error('Unreliable mutant result: ' + file + ':' + mutant.id)
    }
    counts[mutant.status] = (counts[mutant.status] ?? 0) + 1
    for (const id of covered) lookup(id).covered++
    recordKills(killed, mutant.status)
    mutants.push({ file: normalize(file), location: mutant.location, mutator: mutant.mutatorName,
      replacement: mutant.replacement, status: mutant.status, static: mutant.static ?? false,
      coveredBy: covered.map(id => testIds.get(id)), killedBy: killed.map(id => testIds.get(id)) })
  }
}
if (!mutants.length) throw new Error('No mutants generated in selected scope')
const values = [...tests.values()]
const countsByClass = {
  unique: values.filter(test => test.uniqueKills > 0).length,
  sharedOnly: values.filter(test => test.killed > 0 && !test.uniqueKills).length,
  coveredNoKill: values.filter(test => test.covered > 0 && !test.killed).length,
  noObservedCoverage: values.filter(test => !test.covered && !test.killed).length,
}
const summary = { suite, sources, counts, countsByClass, tests: values, mutants }
writeFileSync(dir + '/scope.json', JSON.stringify(summary, null, 2) + '\n')
console.log(`Scope ${suite}: ${sources.join(', ')}`)
console.log('Mutants: ' + JSON.stringify(counts))
console.log('Per-test observations (this scope only): ' + JSON.stringify(countsByClass))
