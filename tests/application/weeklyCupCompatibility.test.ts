import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { VERIFIED_CUP_SCORING, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { compatibleWeeklyCupRevision, requireLegacyCupRace } from '@/application/race/weeklyCupCompatibility'

const week = WEEKLY_CUP_START + 14
const snapshot = weeklyCup(week)
const configuration: WeeklyCupConfiguration = { schemaVersion: 1, source: 'bundled', revision: 'a'.repeat(64), snapshot }

it('allows the exact legacy configuration while the client uses bundled courses and rewards', () => {
  expect(compatibleWeeklyCupRevision(week, configuration)).toBe(configuration.revision)
})

it('blocks mismatched settings instead of starting the wrong race or rewarding the wrong car', () => {
  for (const invalid of [{ ...configuration, source: 'published' as const },
    { ...configuration, snapshot: weeklyCup(week - 7) },
    { ...configuration, snapshot: { ...snapshot, trackIds: [...snapshot.trackIds].reverse() } },
    { ...configuration, snapshot: { ...snapshot, title: 'Different Cup' } }]) {
    expect(() => compatibleWeeklyCupRevision(week, invalid)).toThrow('configuration changed')
  }
})


it('prevents a verified event from entering the legacy local-time race flow', () => {
  expect(() => requireLegacyCupRace(configuration)).not.toThrow()
  expect(() => requireLegacyCupRace(undefined)).not.toThrow()
  expect(() => requireLegacyCupRace({ ...configuration, source: 'published',
    snapshot: { ...snapshot, scoring: VERIFIED_CUP_SCORING } })).toThrow('server-verified race flow')
})
