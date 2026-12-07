import { execFileSync } from 'node:child_process'
import base from '../../stryker.audit.config.mjs'

const sources = JSON.parse(process.env.BASELINE_SOURCES ?? '[]')
const suite = process.env.BASELINE_SUITE
if (!Array.isArray(sources) || !sources.length || sources.length > 5 || !['frontend', 'api'].includes(suite)) {
  throw new Error('Invalid baseline source scope')
}
for (const path of sources) {
  const valid = typeof path === 'string' && /^(src\/|apps\/(api|admin)\/src\/)[\w/-]+\.ts$/.test(path) &&
    !/\.(test|spec|d)\.ts$/.test(path) && (suite === 'api') === path.startsWith('apps/api/')
  if (!valid) throw new Error('Invalid mutation source: ' + path)
}
execFileSync('git', ['ls-files', '--error-unmatch', '--', ...sources], { stdio: 'pipe' })
export default {
  ...base,
  mutate: sources,
  // API integration tests import generated verifier modules. Keep the built
  // package in the sandbox; do not mutate the generated copies.
  ignorePatterns: ['qa/test-audit/node_modules/**', 'qa/results/**', ...(suite === 'api' ? ['!apps/api/dist', '!apps/api/dist/**'] : [])],
  vitest: { ...base.vitest, configFile: 'qa/test-audit/vitest.baseline.config.mjs' },
  reporters: ['progress', 'clear-text', 'json'],
  jsonReporter: { fileName: 'qa/results/test-baseline/mutation.json' },
}
