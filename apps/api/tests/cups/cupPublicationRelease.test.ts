import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cupDriftConditionsReleasePolicy, requireCupDriftConditionsRelease, cupLineupReleasePolicy, requireCupLineupRelease, cupMixedReleasePolicy, requireCupMixedRelease, cupPublicationReleasePolicy, requireCupPublicationRelease, cupAdvanceReleasePolicy, requireCupAdvanceRelease, cupRoundRulesReleasePolicy, requireCupRoundRulesRelease, cupVerifiedReleasePolicy, requireCupVerifiedRelease, cupTunedReleasePolicy, requireCupTunedRelease } from '../../src/cups/cupPublicationRelease.js'

const policy = { github: '4031.1', play: '1250600' }
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', policy.github)
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
})
afterEach(() => vi.unstubAllEnvs())

it('allows GitHub-only distribution and refuses invalid or older release floors', () => {
  expect(cupPublicationReleasePolicy()).toEqual(policy)
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  expect(cupPublicationReleasePolicy()).toEqual({ github: policy.github, play: null })
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', 'invalid')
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

it('requires exact acknowledgment of the unreleased Play state and invalidates it on first promotion', () => {
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  const githubOnly = { github: policy.github, play: null }
  expect(() => requireCupPublicationRelease({ releasePolicy: githubOnly, releaseVerified: true })).not.toThrow()
  expect(() => requireCupPublicationRelease({ releasePolicy: { github: policy.github }, releaseVerified: true })).toThrow(expect.objectContaining({ status: 409 }))
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
  expect(() => requireCupPublicationRelease({ releasePolicy: githubOnly, releaseVerified: true })).toThrow(expect.objectContaining({ status: 409 }))
})

it('requires an advance-compatible published floor independently of ordinary publication', () => {
  vi.stubEnv('TRACKFORGE_CUP_ADVANCE_GITHUB_BUILD', '')
  vi.stubEnv('TRACKFORGE_CUP_ADVANCE_PLAY_BUILD', '')
  expect(cupPublicationReleasePolicy()).toEqual(policy)
  expect(cupAdvanceReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_ADVANCE_GITHUB_BUILD', policy.github)
  expect(cupAdvanceReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  expect(cupAdvanceReleasePolicy()).toEqual({ github: policy.github, play: null })
  expect(() => requireCupAdvanceRelease({ releaseVerified: true, releasePolicy: { github: policy.github, play: null } })).not.toThrow()
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
  vi.stubEnv('TRACKFORGE_CUP_ADVANCE_PLAY_BUILD', policy.play)
  expect(cupAdvanceReleasePolicy()).toEqual(policy)
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '4032.1')
  expect(cupAdvanceReleasePolicy()).toBeNull()
})

it('requires promoted round-rule compatibility for each released platform before publication', () => {
  for (const key of ['TRACKFORGE_CUP_ADVANCE_GITHUB_BUILD', 'TRACKFORGE_CUP_CALENDAR_GITHUB_BUILD']) vi.stubEnv(key, policy.github)
  for (const key of ['TRACKFORGE_CUP_ADVANCE_PLAY_BUILD', 'TRACKFORGE_CUP_CALENDAR_PLAY_BUILD']) vi.stubEnv(key, policy.play)
  vi.stubEnv('TRACKFORGE_CUP_ROUND_RULES_GITHUB_BUILD', '')
  vi.stubEnv('TRACKFORGE_CUP_ROUND_RULES_PLAY_BUILD', '')
  expect(cupRoundRulesReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_ROUND_RULES_GITHUB_BUILD', policy.github)
  expect(cupRoundRulesReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_ROUND_RULES_PLAY_BUILD', policy.play)
  expect(cupRoundRulesReleasePolicy()).toEqual(policy)
  expect(() => requireCupRoundRulesRelease({ releasePolicy: policy, releaseVerified: true })).not.toThrow()
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '4032.1')
  expect(cupRoundRulesReleasePolicy()).toBeNull()
})


it('requires exact protected verified-racing release floors before activation', () => {
  for (const prefix of ['ADVANCE', 'CALENDAR', 'ROUND_RULES']) {
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_PLAY_BUILD`, policy.play)
  }
  vi.stubEnv('TRACKFORGE_CUP_VERIFIED_GITHUB_BUILD', '')
  vi.stubEnv('TRACKFORGE_CUP_VERIFIED_PLAY_BUILD', '')
  expect(cupVerifiedReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_VERIFIED_GITHUB_BUILD', policy.github)
  expect(cupVerifiedReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_VERIFIED_PLAY_BUILD', policy.play)
  expect(cupVerifiedReleasePolicy()).toEqual(policy)
  expect(() => requireCupVerifiedRelease({ releasePolicy: policy, releaseVerified: true })).not.toThrow()
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '4032.1')
  expect(cupVerifiedReleasePolicy()).toBeNull()
})

it('requires a tuning-compatible floor on every released client before tuned publication', () => {
  for (const prefix of ['ADVANCE', 'CALENDAR', 'ROUND_RULES', 'VERIFIED', 'SHIFTED']) {
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_PLAY_BUILD`, policy.play)
  }
  expect(cupTunedReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_TUNED_GITHUB_BUILD', policy.github)
  expect(cupTunedReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_TUNED_PLAY_BUILD', policy.play)
  expect(cupTunedReleasePolicy()).toEqual(policy)
  expect(() => requireCupTunedRelease({ releasePolicy: policy, releaseVerified: true })).not.toThrow()
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '4032.1')
  expect(cupTunedReleasePolicy()).toBeNull()
})

it('keeps mixed publication closed until all released clients can score both rounds', () => {
  for (const prefix of ['ADVANCE', 'CALENDAR', 'ROUND_RULES', 'VERIFIED', 'SHIFTED', 'TUNED']) {
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_PLAY_BUILD`, policy.play)
  }
  expect(cupTunedReleasePolicy()).toEqual(policy)
  expect(cupMixedReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_MIXED_GITHUB_BUILD', policy.github)
  const body = { releasePolicy: policy, releaseVerified: true }
  expect(() => requireCupMixedRelease(body)).toThrow(expect.objectContaining({ status: 409 }))
  vi.stubEnv('TRACKFORGE_CUP_MIXED_PLAY_BUILD', policy.play)
  expect(() => requireCupMixedRelease(body)).not.toThrow()
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '1250601')
  expect(cupMixedReleasePolicy()).toBeNull()
})

it('requires promotion of lineup-aware clients separately from the fixed mixed pair', () => {
  for (const prefix of ['ADVANCE', 'CALENDAR', 'ROUND_RULES', 'VERIFIED', 'SHIFTED', 'TUNED', 'MIXED']) {
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_PLAY_BUILD`, policy.play)
  }
  expect(cupMixedReleasePolicy()).toEqual(policy)
  expect(cupLineupReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_LINEUP_GITHUB_BUILD', policy.github)
  const body = { releasePolicy: policy, releaseVerified: true }
  expect(() => requireCupLineupRelease(body)).toThrow(expect.objectContaining({ status: 409 }))
  vi.stubEnv('TRACKFORGE_CUP_LINEUP_PLAY_BUILD', policy.play)
  expect(() => requireCupLineupRelease(body)).not.toThrow()
})

it('requires an updated minimum for custom Drift conditions without changing clear/day lineup policy', () => {
  for (const prefix of ['ADVANCE', 'CALENDAR', 'ROUND_RULES', 'VERIFIED', 'SHIFTED', 'TUNED', 'MIXED', 'LINEUP']) {
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_GITHUB_BUILD`, policy.github)
    vi.stubEnv(`TRACKFORGE_CUP_${prefix}_PLAY_BUILD`, policy.play)
  }
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_GITHUB_BUILD', '')
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_PLAY_BUILD', '')
  expect(cupLineupReleasePolicy()).toEqual(policy)
  expect(cupDriftConditionsReleasePolicy()).toBeNull()
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_GITHUB_BUILD', policy.github)
  const body = { releasePolicy: policy, releaseVerified: true }
  expect(() => requireCupDriftConditionsRelease(body)).toThrow(expect.objectContaining({ status: 409 }))
  vi.stubEnv('TRACKFORGE_CUP_DRIFT_CONDITIONS_PLAY_BUILD', policy.play)
  expect(() => requireCupDriftConditionsRelease(body)).not.toThrow()
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  expect(cupDriftConditionsReleasePolicy()).toEqual({ github: policy.github, play: null })
})
