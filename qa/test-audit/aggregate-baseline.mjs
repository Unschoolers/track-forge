import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = 'qa/results/test-baseline'
const input = join(dir, 'input')
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const manifest = read(join(input, 'baseline-manifest', 'manifest.json'))
const tests = new Map()
const mutants = []
const missing = []
const completed = []
const statusCounts = {}
for (const shard of manifest.selected) {
  const path = join(input, 'baseline-' + shard.id, 'scope.json')
  if (!existsSync(path)) { missing.push(shard.id); continue }
  const report = read(path)
  if (report.suite !== shard.suite || JSON.stringify(report.sources) !== JSON.stringify(shard.sources)) {
    throw new Error('Scope does not match manifest: ' + shard.id)
  }
  completed.push(shard.id)
  for (const test of report.tests) {
    const key = JSON.stringify([report.suite, test.file, test.name, test.location])
    const combined = tests.get(key) ?? { suite: report.suite, file: test.file, name: test.name,
      location: test.location, covered: 0, killed: 0, uniqueKills: 0, observedScopes: 0 }
    combined.covered += test.covered
    combined.killed += test.killed
    combined.uniqueKills += test.uniqueKills
    combined.observedScopes++
    tests.set(key, combined)
  }
  for (const [status, count] of Object.entries(report.counts)) statusCounts[status] = (statusCounts[status] ?? 0) + count
  for (const mutant of report.mutants) mutants.push({ ...mutant, suite: report.suite, scope: shard.id })
}
const timings = []
const missingTimings = []
if (manifest.wave === 0) {
  for (const suite of ['frontend-fast', 'ai-matrix', 'api']) {
    const path = join(input, 'baseline-timing-' + suite, suite + '-summary.json')
    if (existsSync(path)) timings.push(read(path))
    else missingTimings.push(suite)
  }
}
const allTests = [...tests.values()]
const classifications = {
  unique: allTests.filter(test => test.uniqueKills > 0).length,
  sharedOnly: allTests.filter(test => test.killed > 0 && !test.uniqueKills).length,
  coveredNoKill: allTests.filter(test => test.covered > 0 && !test.killed).length,
  noObservedCoverage: allTests.filter(test => !test.covered && !test.killed).length,
}
const plannedSources = manifest.selected.flatMap(shard => shard.sources)
const generatedSources = new Set(mutants.map(mutant => mutant.file))
const complete = missing.length === 0 && missingTimings.length === 0
const result = { revision: manifest.revision, wave: manifest.wave, totalWaves: manifest.totalWaves,
  complete, completed, missing, missingTimings, plannedSources, sourcesWithMutants: [...generatedSources],
  sourcesWithoutObservedMutants: plannedSources.filter(source => !generatedSources.has(source)),
  totalInventory: manifest.productionFiles.length, statusCounts, classifications, tests: allTests, mutants, timings }
writeFileSync(join(dir, 'aggregate.json'), JSON.stringify(result, null, 2) + '\n')
console.log(`## Mutation baseline — wave ${manifest.wave}`)
console.log(`Completed ${completed.length}/${manifest.selected.length} scopes; ${generatedSources.size}/${manifest.productionFiles.length} inventoried files generated mutants in this wave.`)
console.log('Mutant statuses: ' + JSON.stringify(statusCounts))
console.log('Observed test classifications (not deletion decisions): ' + JSON.stringify(classifications))
for (const timing of timings) console.log(`${timing.suite}: ${timing.tests} tests, ${timing.wallSeconds}s wall time`)
if (!complete) throw new Error('Incomplete wave: ' + [...missing, ...missingTimings].join(', '))
