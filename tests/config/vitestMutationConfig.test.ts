import { resolve } from 'node:path'
import { loadConfigFromFile } from 'vite'
import { describe, expect, it, vi } from 'vitest'

async function loadConfig(path: string) {
  const result = await loadConfigFromFile({ command: 'serve', mode: 'test' }, path)
  if (!result) throw new Error(`Could not load ${path}`)
  return result.config
}

async function expectSharedDefaults(path: string) {
  const base = await loadConfig('vite.config.ts')
  const config = await loadConfig(path)
  const shared = {
    resolve: { alias: { '@': resolve('src') } },
    test: { isolate: false, environment: 'node', setupFiles: ['tests/resetModuleCache.ts'] },
  }
  expect(base).toMatchObject(shared)
  expect(config).toMatchObject(shared)
  expect(config.resolve).toEqual(base.resolve)
  return config
}

describe('mutation Vitest configuration', () => {
  it('preserves shared defaults while selecting one test', async () => {
    vi.stubEnv('MUTATION_TEST', 'tests/ui/example.test.ts')
    try {
      const config = await expectSharedDefaults('vitest.audit.config.ts')
      expect(config).toMatchObject({ test: { include: ['tests/ui/example.test.ts'] } })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it.each(['frontend', 'api'])('preserves shared defaults for the %s baseline', async suite => {
    vi.stubEnv('BASELINE_SUITE', suite)
    try {
      const config = await expectSharedDefaults('qa/test-audit/vitest.baseline.config.mjs')
      const include = suite === 'api' ? ['apps/api/tests/**/*.test.ts'] : ['tests/**/*.test.ts']
      expect(config).toMatchObject({ test: { include } })
      if (suite === 'frontend') {
        expect(config).toMatchObject({ test: { exclude: ['tests/domain/aiFourCarHardImprovements.test.ts'] } })
      } else {
        expect(config).not.toHaveProperty('test.exclude')
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
