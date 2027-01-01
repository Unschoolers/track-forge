import { describe, expect, it } from 'vitest'
import { advanceForgeCupProgress, advanceForgeProgress, decodeForgeProgress, forgeLevel, FORGE_LANES, FORGE_PASS, forgeReward, forgeSpinCount, isForgeActive } from '@/domain/progression/forgePass'
import { seasonalFeatureRegistry } from '@/domain/progression/seasonalFeatureRegistry'
import { dailyArcadeGame } from '@/domain/progression/featuredQuests'
import { claimQuestReward, isRewardComplete, newQuestLedger, periodIds, QUEST_KINDS, QUEST_OBJECTIVES, QUEST_RULES, type QuestObjective } from '@/domain/progression/quests'

const seasonId = FORGE_PASS.id
const day = periodIds(FORGE_PASS.startsAt).daily
const spin = { seasonId, lane: 'founder', day: 1, color: 'green' } as const
const progress = { seasonId, days: [day], spins: [spin] }

describe('Winter Legends', () => {
  it('registers one free non-giftable season with 28 UTC dates and 20 milestones', () => {
    const pass = seasonalFeatureRegistry().find(entry => entry.kind === 'forge-pass')
    expect(pass?.definition).toBe(FORGE_PASS)
    expect(pass?.gifting).toBe('not-giftable')
    expect(isForgeActive(Date.parse('2026-12-20T23:59:59Z'))).toBe(false)
    expect(isForgeActive(Date.parse('2026-12-21T00:00:00Z'))).toBe(true)
    expect(isForgeActive(Date.parse('2027-01-17T23:59:59Z'))).toBe(true)
    expect(isForgeActive(Date.parse('2027-01-18T00:00:00Z'))).toBe(false)
    expect(FORGE_PASS.endsAt - FORGE_PASS.startsAt).toBe(28 * 86_400_000)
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
  it('counts only free-track spins and receipts when advanced rewards are disabled', () => {
    const days = Array.from({ length: 20 }, (_, index) => day + index)
    const spins = [
      { seasonId, day: 2, lane: 'free', color: 'green' },
      { seasonId, day: 1, lane: 'founder', color: 'gold' },
    ] as const
    expect(forgeSpinCount({ seasonId, days, spins })).toBe(28)
    expect(forgeSpinCount({ seasonId, days, spins }, false)).toBe(14)
  })
  it.each([
    { days: [day, day] }, { days: [day + 28] }, { days: [day - 1] }, { spins: [spin, spin] },
    { spins: [{ ...spin, day: 2 }] }, { spins: [{ ...spin, lane: 'free' }] }, { spins: [{ ...spin, color: 'none' }] },
    { spins: [{ ...spin, seasonId: 'other' }] }, { spins: [null] }, { seasonId: 'other' },
  ])('rejects invalid pass state %j', invalid => {
    expect(decodeForgeProgress({ ...progress, ...invalid })).toBeUndefined()
  })
})

it('credits four distinct daily quests once and preserves the five-quest bonus', () => {
  const now = FORGE_PASS.startsAt
  const daily = newQuestLedger(now).daily
  const two = { ...daily, counts: { ...daily.counts, finish: 3, win: 1 } }
  const three = { ...two, counts: { ...two.counts, ghost: 1 } }
  const five = { ...three, counts: { ...three.counts, build: 1, multiplayer: 1 } }
  const enrolled = advanceForgeProgress(undefined, two, now)
  expect(forgeLevel(enrolled)).toBe(0)
  expect(advanceForgeProgress(enrolled, three, now)).toBe(enrolled)
  const four = { ...three, counts: { ...three.counts, multiplayer: 1 } }
  const credited = advanceForgeProgress(enrolled, four, now)
  expect(credited?.days).toEqual([day])
  expect(isRewardComplete(three, 'daily', 'bonus')).toBe(false)
  expect(isRewardComplete(five, 'daily', 'bonus')).toBe(true)
  expect(advanceForgeProgress(credited, five, now)).toBe(credited)
})

it('credits distinct official Cups even when accepted in the same UTC week and preserves daily dates', () => {
  const now = FORGE_PASS.startsAt
  const cup = periodIds(now).weekly
  const first = advanceForgeCupProgress(undefined, cup, now)
  expect(first).toEqual({ seasonId, days: [], spins: [], cups: [cup] })
  expect(advanceForgeCupProgress(first, cup, now)).toBe(first)
  const second = advanceForgeCupProgress(first, cup + 7, now + 1)
  expect(forgeLevel(second)).toBe(2)
  expect(decodeForgeProgress({ ...second, spins: [spin] })?.spins).toEqual([spin])
  expect(decodeForgeProgress({ ...second, cups: [cup, cup] })).toBeUndefined()
  expect(decodeForgeProgress({ ...second, cups: [cup + 1] })).toBeUndefined()
})

it('requires in-season acceptance and stops combined progress at level 20', () => {
  const now = FORGE_PASS.startsAt
  const cup = periodIds(now).weekly
  expect(advanceForgeCupProgress(undefined, cup, now - 1)).toBeUndefined()
  expect(advanceForgeCupProgress(undefined, cup, FORGE_PASS.endsAt)).toBeUndefined()
  const almost = { ...progress, days: Array.from({ length: 19 }, (_, index) => day + index) }
  const complete = advanceForgeCupProgress(almost, cup, FORGE_PASS.endsAt - 1)
  expect(forgeLevel(complete)).toBe(20)
  expect(advanceForgeCupProgress(complete, cup + 7, now)).toBe(complete)
  expect(decodeForgeProgress({ ...complete, cups: [cup, cup + 7] })).toBeUndefined()
})

const dailySets: QuestObjective[][] = [[]]
for (const kind of QUEST_OBJECTIVES) dailySets.push(...dailySets.map(set => [...set, kind]))

it.each(dailySets.map(completed => ({ completed })))('separates level eligibility from the paint bonus for $completed', ({ completed }) => {
  const now = FORGE_PASS.startsAt
  const ledger = newQuestLedger(now)
  const counts = { ...ledger.daily.counts }
  for (const kind of QUEST_KINDS) counts[kind] = QUEST_RULES[kind].daily.target - Number(!completed.includes(kind))
  const featured = { drift: Number(completed.includes('drift')), medals: completed.includes('arcade') ? [dailyArcadeGame(day)] : [] }
  const daily = { ...ledger.daily, counts, featured }
  const pass = advanceForgeProgress(undefined, daily, now)
  expect(pass?.days).toEqual(completed.length >= 4 ? [day] : [])
  expect(advanceForgeProgress(pass, { ...daily, claimed: completed }, now + 1)).toBe(pass)
  const bonus = claimQuestReward({ ...ledger, daily }, now, { period: 'daily', periodId: day, reward: 'bonus' }, () => 0)
  expect(bonus.balance).toBe(completed.length >= 5 ? 10 : 0)
})

it('credits consecutive UTC days across midnight without replaying the earlier ledger', () => {
  const midnight = FORGE_PASS.startsAt + 86_400_000
  const dailyAt = (now: number) => {
    const daily = newQuestLedger(now).daily
    return { ...daily, counts: { ...daily.counts, ghost: 1, finish: 3, win: 1, multiplayer: 1 } }
  }
  const yesterday = dailyAt(midnight - 1)
  const today = dailyAt(midnight)
  const first = advanceForgeProgress(undefined, yesterday, midnight - 1)
  expect(advanceForgeProgress(first, yesterday, midnight)).toBe(first)
  expect(advanceForgeProgress(first, today, midnight - 1)).toBe(first)
  const second = advanceForgeProgress(first, today, midnight)
  expect(second?.days).toEqual([day, day + 1])
  expect(advanceForgeProgress(second, dailyAt(FORGE_PASS.endsAt), FORGE_PASS.endsAt)).toBe(second)
})
