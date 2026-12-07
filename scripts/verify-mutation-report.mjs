import { readFileSync } from 'node:fs'

const report = JSON.parse(readFileSync('qa/results/test-audit/mutation.json', 'utf8'))
const mutants = Object.values(report.files).flatMap(file => file.mutants)
if (!mutants.length) throw new Error('No mutants in mutation report')
const invalid = mutants.filter(mutant =>
  (mutant.status === 'Survived' && mutant.testsCompleted === 0 && (mutant.coveredBy?.length || mutant.static)) ||
  mutant.status === 'RuntimeError' || mutant.status === 'CompileError')
if (invalid.length) {
  throw new Error(`Unreliable mutation report: ${invalid.length} zero-test survivors or tool errors. Inspect mutation.json.`)
}
const source = process.env.MUTATION_SOURCE ?? 'src/domain/race/ai/catchUp.ts'
const test = process.env.MUTATION_TEST ?? 'tests/domain/aiCatchUp.test.ts'
if (source === 'src/domain/race/ai/catchUp.ts' && test === 'tests/domain/aiCatchUp.test.ts' &&
    !mutants.some(mutant => mutant.status === 'Killed' && mutant.killedBy?.length > 0)) {
  throw new Error('Catch-up pilot failed to demonstrate per-test mutation detection')
}
const counts = {}
for (const mutant of mutants) counts[mutant.status] = (counts[mutant.status] ?? 0) + 1
console.log('Mutation report status counts:', JSON.stringify(counts))
