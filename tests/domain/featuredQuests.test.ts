import { expect, it } from 'vitest'
import { ARCADE_KINDS } from '@/domain/playground/arcade'
import { CAR_IDS } from '@/domain/carId'
import { dailyArcadeGame, dailyDriftGoal, validFeaturedProgress, type FeaturedEvent } from '@/domain/progression/featuredQuests'
import { advanceQuests, claimableRewards, claimQuestReward, completedQuests, markQuestClaimed, newQuestLedger,
  periodIds, questClaimed, refreshQuestLedger, type QuestLedger, type QuestPeriod } from '@/domain/progression/quests'

const monday = Date.UTC(2026, 11, 28)
const day = 86_400_000
const drift = (time: number, hunterPoints = 1): FeaturedEvent => ({
  kind: 'drift', car: dailyDriftGoal(periodIds(time).daily).car, improved: true,
  evidence: { clean: true, skill: hunterPoints > 0, hunterPoints },
})
const arcade = (time: number): FeaturedEvent => ({
  kind: 'arcade', evidence: { kind: dailyArcadeGame(periodIds(time).daily), medal: true },
})

it('rotates four Drift goals, all four cars and all three Arcade games without weekly configuration', () => {
  const days = Array.from({ length: 16 }, (_, i) => periodIds(monday + i * day).daily)
  expect(new Set(days.slice(0, 4).map(id => dailyDriftGoal(id).goal)).size).toBe(4)
  expect(new Set(days.map(dailyDriftGoal).filter(item => item.goal === 'car').map(item => item.car))).toEqual(new Set(CAR_IDS))
  expect(new Set(days.slice(0, 3).map(dailyArcadeGame))).toEqual(new Set(ARCADE_KINDS))
  for (const id of days) {
    const time = id * day
    const initial = newQuestLedger(time)
    const wrongCar = dailyDriftGoal(id).car === 'blue' ? 'red' : 'blue'
    const missed = advanceQuests(initial, time, { kind: 'drift', car: wrongCar, improved: false,
      evidence: { skill: false, clean: false, hunterPoints: 0 } })
    expect(missed).toBe(initial)
    expect(claimableRewards(advanceQuests(initial, time, drift(time)).daily, 'daily')).toEqual(['drift'])
  }
})

it('counts each medal once, accepts a later daily replay, and caps Hunter independently', () => {
  const initial = newQuestLedger(monday)
  const game = dailyArcadeGame(initial.daily.id)
  const miss = { kind: 'arcade', evidence: { kind: game, medal: false } } as const
  expect(advanceQuests(initial, monday, miss)).toBe(initial)
  const first = advanceQuests(initial, monday, arcade(monday))
  expect(advanceQuests(first, monday, arcade(monday))).toBe(first)
  const tomorrow = monday + day
  const next = advanceQuests(first, tomorrow, arcade(monday))
  expect(next.weekly).toBe(first.weekly)
  expect(next.daily.featured).toBeUndefined()
  const again = advanceQuests(next, monday + 3 * day, arcade(monday))
  expect(again.weekly).toBe(first.weekly)
  expect(again.daily.featured?.medals).toEqual([game])
  let ledger = again
  for (const kind of ARCADE_KINDS) ledger = advanceQuests(ledger, monday + 3 * day, { kind: 'arcade', evidence: { kind, medal: true } })
  for (const points of [3, 3, 1]) ledger = advanceQuests(ledger, monday + 3 * day, drift(monday, points))
  expect(ledger.weekly.featured?.drift).toBe(5)
  expect(claimableRewards(ledger.weekly, 'weekly')).toEqual(['drift', 'arcade'])
  expect(ledger.weekly.counts).toEqual(initial.weekly.counts)
})

it('excludes delayed results from expired periods and preserves any claimed legacy bonus', () => {
  const initial = newQuestLedger(monday)
  const old = { ...initial, daily: { ...initial.daily, counts: { finish: 3, build: 1, win: 1, ghost: 1, multiplayer: 1 },
    claimed: ['bonus' as const] } }
  const updated = advanceQuests(old, monday, drift(monday))
  expect(claimableRewards(updated.daily, 'daily')).not.toContain('bonus')
  expect(updated.daily.claimed).toBe(old.daily.claimed)
  const later = advanceQuests(updated, monday + day, drift(monday), monday)
  expect(later.daily.featured).toBeUndefined()
  expect(later.weekly.featured?.drift).toBe(2)
  const reset = advanceQuests(later, monday + 7 * day, drift(monday), monday)
  expect(reset).toEqual(refreshQuestLedger(later, monday + 7 * day))
  expect(advanceQuests(reset, monday, drift(monday))).toBe(reset)
})

function redeemAll(start: QuestLedger, period: QuestPeriod, time: number) {
  let ledger = start
  for (const reward of claimableRewards(ledger[period], period)) {
    const claim = { period, periodId: ledger[period].id, reward }
    ledger = claimQuestReward(ledger, time, claim, () => 0)
    expect(questClaimed(ledger[period], reward)).toBe(true)
    expect(claimQuestReward(ledger, time, claim)).toBe(ledger)
    expect(markQuestClaimed(ledger[period], reward)).toBe(ledger[period])
  }
  return ledger
}

it('pays 75 per day plus 185 weekly, without reissuing the bonus on the sixth or seventh objective', () => {
  let ledger = newQuestLedger(monday)
  for (let i = 0; i < 7; i++) {
    const time = monday + day * i
    ledger = advanceQuests(ledger, time, drift(time))
    ledger = advanceQuests(ledger, time, arcade(time))
    for (let n = 0; n < 3; n++) ledger = advanceQuests(ledger, time, { kind: 'race', activities: ['win', 'finish', 'ghost'] })
    expect(completedQuests(ledger.daily, 'daily')).toBe(5)
    ledger = claimQuestReward(ledger, time, { period: 'daily', periodId: ledger.daily.id, reward: 'bonus' }, () => 0)
    ledger = advanceQuests(ledger, time, { kind: 'build', trackId: String(i) })
    ledger = advanceQuests(ledger, time, { kind: 'race', activities: ['multiplayer'] })
    expect(completedQuests(ledger.daily, 'daily')).toBe(7)
    ledger = redeemAll(ledger, 'daily', time)
    expect(ledger.balance).toBe((i + 1) * 75)
  }
  expect(completedQuests(ledger.weekly, 'weekly')).toBe(7)
  expect(redeemAll(ledger, 'weekly', monday + 6 * day).balance).toBe(710)
})

it('rejects invalid counters, duplicate medals, mismatched games and unearned claims', () => {
  const id = periodIds(monday).daily
  const other = dailyArcadeGame(id + 1)
  for (const bad of [{ drift: 2 }, { drift: -1 }, { drift: 0.2 }, { medals: [other] }, { claimed: ['drift'] },
    { medals: ['fake'] }, { claimed: ['arcade'] }, { drift: 1, claimed: ['drift', 'drift'] }]) {
    expect(validFeaturedProgress(bad, 'daily', id)).toBe(false)
  }
  expect(validFeaturedProgress({ medals: [other, other] }, 'weekly', id)).toBe(false)
  expect(validFeaturedProgress({ drift: 6 }, 'weekly', id)).toBe(false)
  expect(validFeaturedProgress({ drift: 5, medals: ARCADE_KINDS, claimed: ['drift', 'arcade'] }, 'weekly', id)).toBe(true)
})
