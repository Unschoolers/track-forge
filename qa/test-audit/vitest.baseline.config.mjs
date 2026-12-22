import baseConfig from '../../vite.config.ts'

const suite = process.env.BASELINE_SUITE
if (suite !== 'frontend' && suite !== 'api') throw new Error('Invalid mutation suite')

export default env => {
  const base = baseConfig(env)
  return {
    ...base,
    test: {
      ...base.test,
      include: suite === 'api' ? ['apps/api/tests/**/*.test.ts'] : ['tests/**/*.test.ts'],
      // The separate slow matrix is timed independently; no claim of its mutant coverage.
      ...(suite === 'frontend' ? { exclude: ['tests/domain/aiFourCarHardImprovements.test.ts'] } : {}),
    },
  }
}
