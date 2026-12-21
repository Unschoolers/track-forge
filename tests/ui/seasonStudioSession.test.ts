import { describe, expect, it, vi } from 'vitest'
import { advanceForgeProgress, decodeForgeProgress, FORGE_LANES, FORGE_PASS, forgeReward, forgeSpinCount } from '@/domain/progression/forgePass'
import { completedQuests, periodIds } from '@/domain/progression/quests'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { drawPreviewPaint, SeasonSession } from '@/ui/admin/seasonStudio/session'
import { requireFixture } from '../fixtures/requireFixture'

const first = { seasonId: FORGE_PASS.id, day: 1, lane: 'founder' } as const
const firstDate = periodIds(FORGE_PASS.startsAt).daily

describe('Season Studio rehearsal', () => {
  it('enrolls on first activity and counts full daily sets once, even across missed dates', () => {
    const session = new SeasonSession()
    expect(session.progress).toBeUndefined()
    expect(session.now).toBe(FORGE_PASS.startsAt)
    session.completeTask('finish')
    expect(session.progress?.days).toEqual([])
    expect(session.ledger.daily.counts.finish).toBe(3)
    expect(completedQuests(session.ledger.daily, 'daily')).toBe(1)
    session.completeDay()
    session.completeDay()
    expect(session.ledger.daily.claimed).toEqual([])
    expect(session.progress?.days).toEqual([firstDate])
    session.nextDay()
    session.completeTask('build')
    session.nextDay()
    expect(completedQuests(session.ledger.daily, 'daily')).toBe(0)
    session.completeDay()
    expect(session.progress?.days).toEqual([firstDate, firstDate + 2])
    expect(session.ledger.weekly.counts.build).toBe(3)
  })

  it('ignores stale daily snapshots and leaves already credited dates unchanged', () => {
    const session = new SeasonSession()
    session.completeDay()
    const pass = requireFixture(session.progress)
    const { daily } = session.ledger
    expect(advanceForgeProgress(pass, daily, session.now)).toBe(pass)
    session.nextDay()
    expect(advanceForgeProgress(undefined, daily, session.now)).toBeUndefined()
    expect(advanceForgeProgress(pass, daily, session.now)).toBe(pass)
  })

  it('rehearses isolated quest claims and weekly resets without leaking state to another preview', () => {
    const session = new SeasonSession(() => 0)
    const other = new SeasonSession()
    session.jump(7)
    const claim = { period: 'weekly', periodId: session.ledger.weekly.id, reward: 'build' } as const
    session.claim(claim)
    session.claim(claim)
    expect(session.ledger.balance).toBe(25)
    expect(session.ledger.weekly.claimed).toEqual(['build'])
    const featured = session.featured
    session.nextDay()
    expect(session.featured).not.toBe(featured)
    expect(session.ledger.weekly.claimed).toEqual([])
    session.claim(claim)
    expect(session.ledger.balance).toBe(25)
    expect(other.ledger.balance).toBe(0)
    expect(other.progress).toBeUndefined()
  })

  it('uses the featured-car boost for standalone practice without spending an earned spin', () => {
    const session = new SeasonSession()
    session.jump(1)
    const draw = () => 97.5 / 400
    expect(drawPreviewPaint('blue', draw)).toBe('silver')
    expect(drawPreviewPaint('red', draw)).toBe('violet')
    expect(session.ledger.balance).toBe(0)
    expect(forgeSpinCount(requireFixture(session.progress))).toBe(1)
  })

  it('permits only earned spins, keeps them through expiry, and replays without a second draw', () => {
    const draw = vi.fn(() => .999)
    const session = new SeasonSession(draw)
    expect(() => session.spin(first)).toThrow('unavailable')
    session.completeDay()
    expect(() => session.spin({ ...first, lane: 'free' })).toThrow('unavailable')
    expect(() => session.spin({ ...first, day: 2 })).toThrow('unavailable')
    expect(() => session.spin({ ...first, seasonId: 'another' })).toThrow('unavailable')
    for (let i = 0; i < 28; i++) session.nextDay()
    session.nextDay()
    session.completeDay()
    expect(session.now).toBe(FORGE_PASS.endsAt)
    expect(session.ended).toBe(true)
    expect(session.day).toBe(28)
    expect(session.progress?.days).toEqual([firstDate])
    expect(session.spin(first)).toBe('blue')
    expect(session.spin(first)).toBe('blue')
    expect(draw).toHaveBeenCalledOnce()
    expect(session.ledger.balance).toBe(1)
    expect(session.ledger.inventory.blue).toBe(1)
    expect(session.progress?.spins).toEqual([{ ...first, color: 'blue' }])
  })

  it('unlocks every milestone, spends all 30 distinct spins and can rewind or restart', () => {
    const session = new SeasonSession(() => 0)
    session.jump(FORGE_PASS.levels)
    expect(session.day).toBe(20)
    expect(forgeSpinCount(requireFixture(session.progress))).toBe(30)
    session.nextDay()
    session.completeDay()
    expect(session.progress?.days).toHaveLength(20)
    for (let day = 1; day <= FORGE_PASS.levels; day++) {
      for (const lane of FORGE_LANES) {
        if (forgeReward(day, lane)?.kind === 'spin') session.spin({ seasonId: FORGE_PASS.id, lane, day })
      }
    }
    expect(forgeSpinCount(requireFixture(session.progress))).toBe(0)
    expect(session.ledger.balance).toBe(30)
    expect(decodeForgeProgress(session.progress)).toEqual(session.progress)
    expect(() => session.jump(21)).toThrow(RangeError)
    expect(session.ledger.balance).toBe(30)
    session.jump(1)
    expect(session.ledger.balance).toBe(0)
    expect(session.progress?.spins).toEqual([])
    session.jump(0)
    expect(session.day).toBe(1)
    expect(session.progress).toBeUndefined()
    expect(completedQuests(session.ledger.daily, 'daily')).toBe(0)
  })
})

it('credits the nominal Cup after an effective date shift independently of the UTC quest reset', () => {
  const day = 86_400_000
  const startsAt = winterSeason.endsAt
  const season = { ...winterSeason, id: '11111111-1111-4111-8111-111111111111', startsAt, endsAt: startsAt + 20 * day,
    weeks: [20843, 20850, 20857] }
  const windows = [
    { week: 20843, startsAt, endsAt: startsAt + 6 * day },
    { week: 20850, startsAt: startsAt + 6 * day, endsAt: startsAt + 13 * day },
  ]
  const session = new SeasonSession(Math.random, season, windows)
  session.completeCup()
  for (let i = 0; i < 6; i++) session.nextDay()
  expect(session.canCompleteCup).toBe(true)
  session.completeCup()
  session.nextDay()
  expect(session.canCompleteCup).toBe(false)
  expect(session.progress?.cups).toEqual([20843, 20850])
})
