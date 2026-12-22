import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'
import { parseGameVersion } from './src/infrastructure/gameVersion'

export default defineConfig(({ command }) => ({
  ...(command === 'build' ? {
    define: {
      'import.meta.env.TRACKFORGE_GAME_VERSION': JSON.stringify(parseGameVersion(process.env.GITHUB_SHA)),
    },
  } : {}),
  // The same game bundle must load at the site root and in itch.io's
  // versioned /html/<upload>-<build>/ directory.
  base: './',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    isolate: false,
    setupFiles: ['tests/resetModuleCache.ts'],
    environment: 'node',
    include: process.env.AI_BENCHMARK === '1'
      ? ['qa/lanes/*.benchmark.ts']
      : ['tests/**/*.test.ts'],
  },
  build: {
    target: 'es2023',
    // Phaser is a substantial engine dependency; this limit still flags
    // unexpected growth above the known engine-inclusive application bundle.
    chunkSizeWarningLimit: 1500,
  },
}))
