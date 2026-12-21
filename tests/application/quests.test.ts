import { describe, expect, it } from 'vitest'
import { advanceQuests, claimableRewards, claimQuestReward, completedQuests, newQuestLedger, refreshQuestLedger, type QuestLedger } from '@/domain/progression/quests'
import { QuestService, isNearbyQuestWin, questEventForRace } from '@/application/progression/questService'
import type { RaceResult } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'
import { requireFixture } from '../fixtures/requireFixture'

const monday = Date.UTC(2026, 10, 23)
const day = 86_400_000
const baseResult: RaceResult = {
  outcome: 'finished', mode: 'normal', trackId: asTrackId('track'), trackName: 'Track',
  playerPlace: 1, playerTime: 20, newRecord: false, standings: [
    { id: 'rival', car: 'red', player: false, place: 2, finishTime: 25, lap: 2 },
  ], highScores: [],
}

describe('daily and weekly quests', () => {
  it('reveals one matching color per random draw and never rerolls a redeemed claim', () => {
    const ledger = advanceQuests(newQuestLedger(monday), monday, { kind: 'build', trackId: 'new' })
    const draws = Array.from({ length: 10 }, (_, index) => index % 2 === 0 ? 0 : .999)
    const claim = { period: 'daily' as const, periodId: ledger.daily.id, reward: 'build' as const }
    const next = claimQuestReward(ledger, monday, claim, () => draws.shift() ?? 0)
    expect(next.inventory.cyan).toBe(5)
    expect(next.inventory.blue).toBe(5)
    expect(next.balance).toBe(10)
    expect(claimQuestReward(next, monday, claim, () => { throw Error('Duplicate draw') })).toBe(next)
  })

  it('awards every reward and both bonuses exactly once (520 cans per perfect week)', () => {
    let ledger = newQuestLedger(monday)
    for (let d = 0; d < 7; d++) {
      const now = monday + d * day
      ledger = advanceQuests(ledger, now, { kind: 'build', trackId: `track-${d}` })
      for (const activity of ['win', 'multiplayer', 'ghost'] as const) {
        ledger = advanceQuests(ledger, now, { kind: 'race', activities: ['finish', activity] })
      }
      expect(completedQuests(ledger.daily, 'daily')).toBe(5)
      const beforeClaims = ledger.balance
      for (const reward of claimableRewards(ledger.daily, 'daily')) {
        const claim = { period: 'daily' as const, periodId: ledger.daily.id, reward }
        ledger = claimQuestReward(ledger, now, claim)
        expect(claimQuestReward(ledger, now, claim)).toBe(ledger)
      }
      expect(ledger.balance - beforeClaims).toBe(55)
      for (const reward of claimableRewards(ledger.weekly, 'weekly')) {
        ledger = claimQuestReward(ledger, now, { period: 'weekly', periodId: ledger.weekly.id, reward })
      }
      if (d === 0) {
        const extra = advanceQuests(ledger, now, { kind: 'race', activities: ['finish'] })
        expect(extra.daily).toBe(ledger.daily)
        expect(extra.weekly.counts.finish).toBe(4)
        expect(extra.balance).toBe(ledger.balance)
      }
    }
    expect(ledger.balance).toBe(520)
    expect(advanceQuests(ledger, monday + 6 * day, { kind: 'race', activities: ['finish', 'win'] })).toBe(ledger)
    expect(completedQuests(ledger.weekly, 'weekly')).toBe(5)
    const next = refreshQuestLedger(ledger, monday + 7 * day)
    expect(next.balance).toBe(520)
    expect(completedQuests(next.daily, 'daily')).toBe(0)
    expect(completedQuests(next.weekly, 'weekly')).toBe(0)
  })

  it('does not redeem incomplete or expired rewards, and completion alone never credits balance', () => {
    const initial = newQuestLedger(monday)
    const claim = { period: 'daily' as const, periodId: initial.daily.id, reward: 'build' as const }
    expect(claimQuestReward(initial, monday, claim)).toBe(initial)
    const complete = advanceQuests(initial, monday, { kind: 'build', trackId: 'new' })
    expect(complete.balance).toBe(0)
    expect(claimableRewards(complete.daily, 'daily')).toEqual(['build'])
    const expired = claimQuestReward(complete, monday + day, claim)
    expect(expired.balance).toBe(0)
    expect(expired.daily.claimed).toEqual([])
    const later = advanceQuests(expired, monday + day, { kind: 'build', trackId: 'next' })
    expect(claimQuestReward(later, monday + day, claim)).toBe(later)
  })

  it('deduplicates track IDs within each period and keeps weekly progress across days', () => {
    const first = advanceQuests(newQuestLedger(monday), monday, { kind: 'build', trackId: 'a' })
    const repeated = advanceQuests(first, monday + day, { kind: 'build', trackId: 'a' })
    expect(repeated.weekly.counts.build).toBe(1)
    expect(repeated.daily.counts.build).toBe(1)
    expect(advanceQuests(repeated, monday, { kind: 'build', trackId: 'b' })).toBe(repeated)
  })

  it('credits only real finishes, competitive wins and strictly beaten ghosts', () => {
    expect(questEventForRace(baseResult)).toEqual({ kind: 'race', activities: ['finish', 'win'] })
    expect(questEventForRace({ ...baseResult, mode: 'nearby' })).toEqual({ kind: 'race', activities: ['finish', 'multiplayer'] })
    expect(questEventForRace({ ...baseResult, mode: 'ghost', ghostTime: 21 })).toEqual({ kind: 'race', activities: ['finish', 'ghost'] })
    expect(questEventForRace({ ...baseResult, mode: 'ghost', ghostTime: 20 })).toEqual({ kind: 'race', activities: ['finish'] })
    expect(questEventForRace({ ...baseResult, mode: 'ghost' })).toEqual({ kind: 'race', activities: ['finish'] })
    expect(questEventForRace({ ...baseResult, mode: 'boost-practice' })).toBeNull()
    expect(questEventForRace({ ...baseResult, playerTime: null })).toBeNull()
  })

  it('counts friend challenge losses, ties and wins toward both multiplayer goals', () => {
    let ledger = newQuestLedger(monday)
    for (const ghostTime of [19, 20, 21]) {
      const event = requireFixture(questEventForRace({ ...baseResult, mode: 'ghost', ghostTime }, 'red', 'friend'))
      expect(event).toEqual({ kind: 'race', car: 'red', activities: ghostTime === 21
        ? ['finish', 'multiplayer', 'ghost'] : ['finish', 'multiplayer'] })
      ledger = advanceQuests(ledger, monday, event)
    }
    expect(ledger.daily.counts).toMatchObject({ finish: 3, multiplayer: 1, ghost: 1, win: 0 })
    expect(ledger.weekly.counts).toMatchObject({ finish: 3, multiplayer: 3, ghost: 1, win: 0 })
  })

  it.each(['personal', 'creator', 'weekly'] as const)('keeps %s ghost races out of multiplayer', origin => {
    expect(questEventForRace({ ...baseResult, mode: 'ghost', ghostTime: 21 }, 'blue', origin))
      .toEqual({ kind: 'race', car: 'blue', activities: ['finish', 'ghost'] })
  })

  it('requires a real challenge finish and a valid friend target for multiplayer credit', () => {
    const race = { ...baseResult, mode: 'ghost' as const, ghostTime: 21 }
    expect(questEventForRace({ ...race, outcome: 'abandoned' }, 'red', 'friend')).toBeNull()
    expect(questEventForRace({ ...race, practiceOnly: true }, 'red', 'friend')).toBeNull()
    expect(questEventForRace({ ...race, ghostTime: 0 }, 'red', 'friend'))
      .toEqual({ kind: 'race', car: 'red', activities: ['finish'] })
  })

  it('credits multiplayer victories only after all opponents are terminal and a real opponent is beaten', () => {
    const local = { local: true, time: 20, left: false }
    const other = { local: false, time: 25, left: false }
    expect(isNearbyQuestWin([local, other])).toBe(true)
    expect(isNearbyQuestWin([local, { ...other, time: undefined }])).toBe(false)
    expect(isNearbyQuestWin([local, { ...other, time: 19 }])).toBe(false)
    expect(isNearbyQuestWin([local, { ...other, time: 20 }])).toBe(false)
    expect(isNearbyQuestWin([local, { ...other, time: undefined, left: true }])).toBe(false)
    expect(isNearbyQuestWin([{ ...local, time: null }, other])).toBe(false)
  })

  it('commits reward and progress together and does not report a failed write as earned', () => {
    let saved: QuestLedger | null = null
    let writable = false
    const store = { load: () => saved, save: (ledger: QuestLedger) => {
      if (!writable) return false
      saved = ledger
      return true
    } }
    const service = new QuestService(store)
    service.record(monday, { kind: 'build', trackId: 'a' })
    expect(service.snapshot(monday).ledger.balance).toBe(0)
    expect(service.snapshot(monday).error).not.toBeNull()
    writable = true
    service.record(monday, { kind: 'build', trackId: 'a' })
    const reloaded = new QuestService(store)
    const progress = reloaded.snapshot(monday).ledger
    expect(progress.balance).toBe(0)
    expect(progress.daily.counts.build).toBe(1)
    const claim = { period: 'daily' as const, periodId: progress.daily.id, reward: 'build' as const }
    writable = false
    expect(reloaded.claim(monday, claim)).toBe(0)
    expect(reloaded.snapshot(monday).ledger.daily.claimed).toEqual([])
    writable = true
    expect(reloaded.claim(monday, claim)).toBe(10)
    expect(reloaded.claim(monday, claim)).toBe(0)
    expect(new QuestService(store).snapshot(monday).ledger.balance).toBe(10)
    expect(service.snapshot(monday).error).toBeNull()
  })
})
