import { defineConfig } from 'vitest/config'
import base from './vite.config'

const test = process.env.MUTATION_TEST ?? 'tests/domain/aiCatchUp.test.ts'
if (!/^tests\/[\w/-]+\.test\.ts$/.test(test)) {
  throw new Error('Invalid mutation test scope')
}

export default defineConfig({
  ...base,
  test: { ...base.test, include: [test] },
})
