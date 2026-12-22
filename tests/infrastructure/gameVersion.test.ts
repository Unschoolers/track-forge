import { afterEach, expect, it, vi } from 'vitest'
import { readGameVersion } from '@/infrastructure/gameVersion'

afterEach(() => vi.unstubAllEnvs())

it('reads the game source revision independently of the installed shell build', () => {
  const revision = 'a'.repeat(40)
  vi.stubEnv('TRACKFORGE_GAME_VERSION', revision)
  vi.stubEnv('VITE_TRACKFORGE_BUILD_RUN', '123')
  vi.stubEnv('VITE_TRACKFORGE_BUILD_ATTEMPT', '2')
  expect(readGameVersion()).toBe(revision)

  vi.stubEnv('VITE_TRACKFORGE_UPDATE_CHANNEL', 'play')
  vi.stubEnv('VITE_TRACKFORGE_PLAY_VERSION_CODE', '1000000')
  expect(readGameVersion()).toBe(revision)
})

it.each([undefined, '', 'not-a-revision', 'f'.repeat(39), `${'f'.repeat(39)}\n`])(
  'reports an unknown game version for invalid source metadata %s',
  (revision) => {
    vi.stubEnv('TRACKFORGE_GAME_VERSION', revision)
    expect(readGameVersion()).toBeNull()
  },
)
