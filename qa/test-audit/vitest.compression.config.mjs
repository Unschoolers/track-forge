import base from '../../vite.config.ts'

export default {
  ...base,
  test: {
    ...base.test,
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/domain/aiFourCarHardImprovements.test.ts'],
    setupFiles: ['qa/test-audit/suite-compression-trace.mjs'],
    pool: 'forks',
    maxWorkers: 4,
    sequence: { concurrent: false, hooks: 'stack' },
  },
}
