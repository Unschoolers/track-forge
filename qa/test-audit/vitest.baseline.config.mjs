import base from '../../vite.config.ts'

const suite = process.env.BASELINE_SUITE
if (suite !== 'frontend' && suite !== 'api') throw new Error('Invalid mutation suite')
export default {
  ...base,
  test: {
    ...base.test,
    include: suite === 'api' ? ['apps/api/tests/**/*.test.ts'] : ['tests/**/*.test.ts'],
    // The separate slow matrix is timed independently; no claim of its mutant coverage.
    ...(suite === 'frontend' ? { exclude: ['tests/domain/aiFourCarHardImprovements.test.ts'] } : {}),
  },
}
