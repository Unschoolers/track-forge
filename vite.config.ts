import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

const FIREBASE_WEB_FIELDS = ['apiKey', 'projectId', 'appId', 'messagingSenderId'] as const

function publicFirebaseConfig(raw: string): string {
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new Error('Invalid Firebase web app configuration.') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid Firebase web app configuration.')
  const input = parsed as Record<string, unknown>
  const fields = FIREBASE_WEB_FIELDS.map(field => {
    const value = input[field]
    if (typeof value !== 'string' || !/^[A-Za-z0-9:_-]{1,256}$/.test(value))
      throw new Error(`Invalid public Firebase web field: ${field}.`)
    return [field, value]
  })
  return JSON.stringify(Object.fromEntries(fields))
}

// Whitelist public fields before Vite embeds values; never expose a whole
// service-account file even if it was mistakenly supplied as web config.
export function firebaseWebBuildDefines(env: Record<string, string | undefined>) {
  const raw = env.TRACKFORGE_FIREBASE_WEB_CONFIG_JSON
  const key = env.TRACKFORGE_FIREBASE_VAPID_KEY
  if (!raw && !key) return {}
  if (!raw || !key || !/^[A-Za-z0-9_-]{64,256}$/.test(key))
    throw new Error('Configure both the public Firebase web app JSON and public VAPID key.')
  return {
    'import.meta.env.TRACKFORGE_FIREBASE_WEB_CONFIG_JSON': JSON.stringify(publicFirebaseConfig(raw)),
    'import.meta.env.TRACKFORGE_FIREBASE_VAPID_KEY': JSON.stringify(key),
  }
}

export default defineConfig(({ command }) => ({
  ...(command === 'build' ? {
    define: {
      // Keep config independent of game source: matched physics runs this config on the base revision.
      'import.meta.env.TRACKFORGE_GAME_VERSION': JSON.stringify(process.env.GITHUB_SHA ?? null),
      ...firebaseWebBuildDefines(process.env),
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
