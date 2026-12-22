import { afterEach, expect, it, vi } from 'vitest'
import { readGamePhysicsVersion } from '@/infrastructure/updates/gamePhysicsVersion'

afterEach(() => vi.unstubAllEnvs())

it('returns the verifier digest embedded in the game build', () => {
  const digest = '0123456789abcdef'.repeat(4)
  vi.stubEnv('VITE_TRACKFORGE_PHYSICS_VERSION', digest)
  expect(readGamePhysicsVersion()).toBe(digest)
})

it.each([undefined, '', '2.0.117.1', 'a'.repeat(63), 'a'.repeat(65), 'A'.repeat(64), 'g'.repeat(64), `${'a'.repeat(64)}\n`])(
  'leaves provenance unavailable for %s',
  version => {
    vi.stubEnv('VITE_TRACKFORGE_PHYSICS_VERSION', version)
    expect(readGamePhysicsVersion()).toBeUndefined()
  },
)
