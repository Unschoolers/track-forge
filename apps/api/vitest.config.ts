import { defineConfig } from 'vitest/config'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  test: {
    isolate: false,
    setupFiles: ['tests/resetModuleCache.ts'],
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
