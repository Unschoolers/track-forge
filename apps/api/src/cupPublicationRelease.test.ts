import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cupPublicationReleasePolicy, requireCupPublicationRelease } from './cupPublicationRelease.js'

const policy = { github: '4031.1', play: '1250600' }
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', policy.github)
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
})
afterEach(() => vi.unstubAllEnvs())

it('requires both enforced release channels and refuses an older GitHub build', () => {
  expect(cupPublicationReleasePolicy()).toEqual(policy)
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  expect(cupPublicationReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '4029.9')
  expect(cupPublicationReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', policy.github)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect(cupPublicationReleasePolicy()).toBeNull()
})

it('requires explicit rollout acknowledgment bound to the exact current floors', () => {
  expect(() => requireCupPublicationRelease({ releasePolicy: policy, releaseVerified: true })).not.toThrow()
  expect(() => requireCupPublicationRelease({ releasePolicy: policy })).toThrow(expect.objectContaining({ status: 409 }))
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '1250601')
  expect(() => requireCupPublicationRelease({ releasePolicy: policy, releaseVerified: true })).toThrow(expect.objectContaining({ status: 409 }))
})
