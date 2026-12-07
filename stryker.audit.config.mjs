import { execFileSync } from 'node:child_process'

const source = process.env.MUTATION_SOURCE ?? 'src/domain/race/ai/catchUp.ts'
const test = process.env.MUTATION_TEST ?? 'tests/domain/aiCatchUp.test.ts'
if (!/^src\/[\w/-]+\.ts$/.test(source) || !/^tests\/[\w/-]+\.test\.ts$/.test(test)) {
  throw new Error('Select one src/ TypeScript file and one tests/ Vitest test file')
}
if (Boolean(process.env.MUTATION_SOURCE) !== Boolean(process.env.MUTATION_TEST)) {
  throw new Error('Set both MUTATION_SOURCE and MUTATION_TEST, or neither')
}
execFileSync('git', ['ls-files', '--error-unmatch', '--', source, test], { stdio: 'pipe' })

// Stryker's Vitest runner 10.0.0 can silently run zero tests with Vitest 5.
// Use the command runner until compatibility is proven, not a misleading score.
export default {
  mutate: [source],
  testRunner: 'command',
  commandRunner: { command: `npm exec -- vitest run --maxWorkers=1 ${test}` },
  coverageAnalysis: 'off',
  concurrency: 2,
  reporters: ['clear-text', 'progress', 'json', 'html'],
  jsonReporter: { fileName: 'qa/results/test-audit/mutation.json' },
  htmlReporter: { fileName: 'qa/results/test-audit/mutation.html' },
  thresholds: { high: 80, low: 60, break: 0 },
}
