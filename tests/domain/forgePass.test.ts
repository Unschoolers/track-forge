import { describe, expect, it } from 'vitest'
import { decodeForgeProgress, FORGE_LANES, FORGE_PASS, forgeReward, forgeSpinCount, isForgeActive } from '@/domain/progression/forgePass'
import { seasonalFeatureRegistry } from '@/domain/progression/seasonalFeatureRegistry'
import { periodIds } from '@/domain/progression/quests'

const seasonId = FORGE_PASS.id
const day = periodIds(FORGE_PASS.startsAt).daily
const spin = { seasonId, lane: 'founder', day: 1, color: 'green' } as const
const progress = { seasonId, days: [day], spins: [spin] }

describe('Winter Legends', () => {
  it('registers one free non-giftable season with 28 UTC dates and 20 milestones', () => {
    const pass = seasonalFeatureRegistry().find(entry => entry.kind === 'forge-pass')
    expect(pass?.definition).toBe(FORGE_PASS)
    expect(pass?.gifting).toBe('not-giftable')
    expect(isForgeActive(Date.parse('2026-12-24T23:59:59Z'))).toBe(false)
    expect(isForgeActive(Date.parse('2026-12-25T00:00:00Z'))).toBe(true)
    expect(isForgeActive(Date.parse('2027-01-21T23:59:59Z'))).toBe(true)
    expect(isForgeActive(Date.parse('2027-01-22T00:00:00Z'))).toBe(false)
    expect(FORGE_PASS.levels).toBe(20)
  })
  it('pairs the four drivers, both emojis and one final sleigh with 30 earned spins', () => {
    const days = Array.from({ length: 20 }, (_, i) => day + i)
    const rewards = days.flatMap((_, i) => FORGE_LANES.map(lane => forgeReward(i + 1, lane)))
    expect(rewards.filter(item => item?.kind === 'card')).toEqual(
      ['blue', 'green', 'red', 'yellow'].flatMap(car => ['Common', 'Legendary'].map(rarity => ({ kind: 'card', car, rarity }))))
    expect(forgeReward(0, 'founder')).toEqual({ kind: 'reaction', id: 'happy-santa' })
    expect(forgeReward(10, 'free')).toEqual({ kind: 'reaction', id: 'cheeky-snowman' })
    expect(forgeReward(20, 'founder')).toEqual({ kind: 'sleigh' })
    expect(forgeReward(21, 'free')).toBeUndefined()
    expect(forgeSpinCount({ seasonId, days, spins: [] })).toBe(30)
    expect(forgeSpinCount(progress)).toBe(0)
    expect(decodeForgeProgress(progress)).toEqual(progress)
  })
  it.each([
    { days: [day, day] }, { days: [day + 28] }, { days: [day - 1] }, { spins: [spin, spin] },
    { spins: [{ ...spin, day: 2 }] }, { spins: [{ ...spin, lane: 'free' }] }, { spins: [{ ...spin, color: 'none' }] },
    { spins: [{ ...spin, seasonId: 'other' }] }, { spins: [null] }, { seasonId: 'other' },
  ])('rejects invalid pass state %j', invalid => {
    expect(decodeForgeProgress({ ...progress, ...invalid })).toBeUndefined()
  })
})
