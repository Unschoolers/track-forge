import { describe, expect, it } from 'vitest'
import { decodeForgeProgress, FORGE_PASS, FORGE_REWARD_SLOTS, forgeLevel } from '../../../../src/domain/progression/forgePass.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/progression/winterEdition.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { createProgress, enrollRehearsalPass, advanceRehearsalLevel, advanceRehearsalDaily, advanceRehearsalCup, type PlayerProgress } from '../../src/progression/progress.js'
import { seasonRewardGrants } from '../../src/progression/seasonGrantProvenance.js'

const now = FORGE_PASS.startsAt - 86_400_000
const initial = () => createProgress('owner', now)

function completedDay(): PlayerProgress {
  const player = initial()
  return { ...player, ledger: { ...player.ledger, daily: { ...player.ledger.daily,
    counts: { ...player.ledger.daily.counts, build: 1, finish: 3, win: 1, ghost: 1 } } } }
}

describe('isolated Forge Pass rehearsal', () => {
  it('enrolls without creating dates or Cup results and records the welcome reward only in the run', () => {
    const before = initial()
    const after = enrollRehearsalPass(before)
    expect(after.forgePass).toEqual({ seasonId: FORGE_PASS.id, days: [], spins: [], rehearsal: { dailyDays: [], adminLevels: 0 } })
    expect(enrollRehearsalPass(after)).toBe(after)
    const grants = seasonRewardGrants(before, after, now, 'run-1')
    expect(grants).toMatchObject([{ isTest: true, testRunId: 'run-1', items: [{ kind: 'reaction', rewardId: 'happy-santa' }] }])
    expect(grants[0]?.id).toContain('test:run-1')
    expect(seasonRewardGrants(before, after, now)[0]).toMatchObject({ isTest: false })
  })

  it('advances with explicit bounded administrative evidence and grants every milestone', () => {
    const start = enrollRehearsalPass(initial())
    let player = start
    for (let i = 0; i < FORGE_PASS.levels; i++) player = advanceRehearsalLevel(player)
    expect(advanceRehearsalLevel(player)).toBe(player)
    expect(player.forgePass).toMatchObject({ days: [], rehearsal: { dailyDays: [], adminLevels: FORGE_PASS.levels } })
    expect(player.forgePass?.cups).toBeUndefined()
    expect(forgeLevel(player.forgePass)).toBe(FORGE_PASS.levels)
    expect(player.ledger).toBe(start.ledger)
    for (const { reward } of FORGE_REWARD_SLOTS) {
      if (reward?.kind === 'card') expect(player.ownedOutfits).toContain(winterCardOutfit(reward.car, reward.rarity))
    }
    expect(player.sleighSkin).toBe('owned')
    const grants = seasonRewardGrants(start, player, now, 'run-1')
    expect(grants).toHaveLength(FORGE_REWARD_SLOTS.filter(slot => slot.day > 0 && slot.reward).length)
    expect(grants.every(grant => grant.isTest && grant.testRunId === 'run-1')).toBe(true)
    expect(new Set(grants.map(grant => grant.id)).size).toBe(grants.length)
    expect(seasonRewardGrants(player, player, now, 'run-1')).toEqual([])
  })

  it('credits only a completed real prelaunch day once', () => {
    const player = completedDay()
    const after = advanceRehearsalDaily(player, now)
    expect(after.forgePass?.rehearsal?.dailyDays).toEqual([periodIds(now).daily])
    expect(after.forgePass?.days).toEqual([])
    expect(advanceRehearsalDaily(after, now)).toBe(after)
    expect(advanceRehearsalDaily(player, now + 86_400_000)).toBe(player)
    expect(advanceRehearsalDaily(initial(), now).forgePass).toBeUndefined()
    expect(advanceRehearsalDaily(player, FORGE_PASS.startsAt)).toBe(player)
  })

  it('accepts only independently verified nominal championship Cups and deduplicates them', () => {
    const player = initial()
    const cup = SEASON_CHAMPIONSHIP.weeks[0]
    const after = advanceRehearsalCup(player, cup)
    expect(after.forgePass?.cups).toEqual([cup])
    expect(after.forgePass?.days).toEqual([])
    expect(advanceRehearsalCup(after, cup)).toBe(after)
    expect(advanceRehearsalCup(player, cup - 7)).toBe(player)
  })

  it('rejects rehearsal data in production and invalid or excessive scoped evidence', () => {
    const pass = advanceRehearsalLevel(initial()).forgePass
    expect(decodeForgeProgress(pass)).toBeUndefined()
    expect(decodeForgeProgress(pass, true)).toEqual(pass)
    expect(decodeForgeProgress({ ...pass, cups: [SEASON_CHAMPIONSHIP.weeks[0] - 7] }, true)).toBeUndefined()
    for (const rehearsal of [
      { dailyDays: [periodIds(now).daily, periodIds(now).daily], adminLevels: 0 },
      { dailyDays: [periodIds(FORGE_PASS.startsAt).daily], adminLevels: 0 },
      { dailyDays: [], adminLevels: -1 },
      { dailyDays: [], adminLevels: 0.5 },
      { dailyDays: [], adminLevels: FORGE_PASS.levels + 1 },
      { dailyDays: [], adminLevels: 1, extra: true },
    ]) expect(decodeForgeProgress({ ...pass, rehearsal }, true)).toBeUndefined()
  })

  it('does not allow rehearsal transitions on a live pass', () => {
    const live = { ...initial(), forgePass: { seasonId: FORGE_PASS.id, days: [], spins: [] } }
    expect(() => enrollRehearsalPass(live)).toThrow('Expected isolated rehearsal')
    expect(() => advanceRehearsalLevel(live)).toThrow('Expected isolated rehearsal')
  })
})
