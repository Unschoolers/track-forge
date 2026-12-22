import { defineConfig } from 'vitest/config'
import baseConfig from './vite.config'

const test = process.env.MUTATION_TEST ?? 'tests/domain/aiCatchUp.test.ts'
if (!/^tests\/[\w/-]+\.test\.ts$/.test(test)) {
  throw new Error('Invalid mutation test scope')
}

export default defineConfig(env => {
  const base = baseConfig(env)
  return {
    ...base,
    test: { ...base.test, include: [test] },
  }
})
