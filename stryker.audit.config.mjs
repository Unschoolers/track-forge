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

// 10.1.1 includes the Vitest 5 test-name fix (#6214).
// Scope via a Vitest config rather than Stryker testFiles (static mutant issue #6144).
export default {
  mutate: [source],
  testRunner: 'vitest',
  plugins: ['@stryker-mutator/vitest-runner'],
  ignorePatterns: ['qa/test-audit/**', 'qa/results/**'],
  vitest: { configFile: 'vitest.audit.config.ts', related: false, pool: 'forks' },
  coverageAnalysis: 'perTest',
  disableBail: true,
  logLevel: 'info',
  concurrency: 2,
  reporters: ['clear-text', 'progress', 'json', 'html'],
  jsonReporter: { fileName: 'qa/results/test-audit/mutation.json' },
  htmlReporter: { fileName: 'qa/results/test-audit/mutation.html' },
  thresholds: { high: 80, low: 60, break: 0 },
}
