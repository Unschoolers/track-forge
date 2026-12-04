import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { addRandomCans, CAR_PALETTE, createPaintInventory, featuredPaintCar, paintDropRate, paintRarity, paintTotal, paintUnlockCost } from '@/domain/progression/carPaint'
import { advanceQuests, claimQuestReward, newQuestLedger, periodIds } from '@/domain/progression/quests'

const start = Date.UTC(2026, 10, 30)
const week = 7 * 86_400_000

describe('paint rarity', () => {
  it('swaps the two December events and resumes the normal rotation at Monday UTC midnight', () => {
    const featuredAt = (now: number) => featuredPaintCar(periodIds(now).weekly)
    expect(featuredAt(start - 1)).toBe('yellow')
    expect(featuredAt(start)).toBe('blue')
    for (const [index, car] of ['blue', 'yellow', 'green', 'red', 'blue', 'red', 'green', 'yellow'].entries()) {
      const reset = start + index * week
      expect(featuredAt(reset)).toBe(car)
      expect(featuredAt(reset + week - 1)).toBe(car)
    }
    expect(featuredAt(start + 4 * week)).toBe('blue')
    expect(featuredAt(start + 5 * week)).toBe('red')
  })

  it.each(CAR_IDS)('gives each car 100 of 400 tickets and exact conditional odds with %s featured', featured => {
    let ticket = 0
    const inventory = addRandomCans(createPaintInventory(), 400, () => (ticket++ + .5) / 400, featured)
    expect(paintTotal(inventory)).toBe(400)
    for (const car of CAR_IDS) {
      const palette = CAR_PALETTE[car]
      const rates = car === featured ? [68, 20, 9, 3] : [70, 20, 9, 1]
      expect(palette.map(color => inventory[color])).toEqual(rates)
      expect(palette.map(color => paintDropRate(car, color, featured))).toEqual(rates)
      expect(palette.map(color => paintRarity(car, color))).toEqual(['Common', 'Uncommon', 'Rare', 'Super rare'])
    }
  })

  it.each(CAR_IDS)('restricts weekly drops to %s and preserves the boosted rates', featured => {
    let ticket = 0
    const inventory = addRandomCans(createPaintInventory(), 100, () => (ticket++ + .5) / 100, featured, true)
    expect(paintTotal(inventory)).toBe(100)
    for (const car of CAR_IDS) {
      expect(CAR_PALETTE[car].map(color => inventory[color])).toEqual(car === featured ? [68, 20, 9, 3] : [0, 0, 0, 0])
      expect(CAR_PALETTE[car].map(color => paintUnlockCost(car, color))).toEqual([80, 50, 30, 15])
    }
  })

  it('rejects invalid randomness and retains inventory without changing ownership', () => {
    const initial = createPaintInventory(7)
    const next = addRandomCans(initial, 1, () => .999, 'yellow')
    expect(next.blue).toBe(8)
    expect(initial.blue).toBe(7)
    for (const invalid of [-1, 1, NaN, Infinity]) {
      expect(() => addRandomCans(initial, 1, () => invalid, 'blue')).toThrow('Invalid paint reward random value')
    }
    expect(paintRarity('blue', 'gold')).toBeUndefined()
    expect(paintDropRate('blue', 'gold', 'blue')).toBeUndefined()
  })

  it('uses the current week for daily and weekly claims and rejects stale reward controls', () => {
    const before = start - 1
    const old = advanceQuests(newQuestLedger(before), before, { kind: 'build', trackId: 'old' })
    const stale = { period: 'daily' as const, periodId: old.daily.id, reward: 'build' as const }
    expect(claimQuestReward(old, start, stale, () => { throw Error('Stale draw') }).balance).toBe(0)
    let current = newQuestLedger(start)
    for (const trackId of ['a', 'b', 'c']) current = advanceQuests(current, start, { kind: 'build', trackId })
    // Ticket 97 is only super rare when Blue is featured.
    const random = () => 97.5 / 400
    current = claimQuestReward(current, start, { period: 'daily', periodId: current.daily.id, reward: 'build' }, random)
    current = claimQuestReward(current, start, { period: 'weekly', periodId: current.weekly.id, reward: 'build' }, random)
    expect(current.inventory.silver).toBe(10)
    expect(current.inventory.cyan).toBe(25)
    expect(current.balance).toBe(35)
    const nextWeek = start + week
    const next = advanceQuests(current, nextWeek, { kind: 'build', trackId: 'd' })
    const claimed = claimQuestReward(next, nextWeek, { period: 'daily', periodId: next.daily.id, reward: 'build' }, random)
    expect(claimed.inventory.silver).toBe(10)
    expect(claimed.inventory.violet).toBe(10)
  })
})
