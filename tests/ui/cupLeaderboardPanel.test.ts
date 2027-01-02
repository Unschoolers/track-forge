// @vitest-environment jsdom
import { waitForUpdate } from '../fixtures/waitForUpdate'
import { describe, expect, it, vi } from 'vitest'
import { CUP_RANKING, weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { TUNED_CUP_TUNING_REVISION } from '@/domain/race/weeklyCupConfiguration'
import { racerArtwork, racerPortrait } from '@/presentation/racerArtwork'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { attachWeeklyCupHeroRank, createCupLeaderboardPanel } from '@/ui/components/cupLeaderboardPanel'

it('loads automatically, shows own best, and never exposes a publication action', async () => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = {
    snapshot: () => ({ userId: '123' }),
    cupLeaderboard: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row })),
    publishCupResult: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row })),
  } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'curated-v2')
  expect(cloud.cupLeaderboard).toHaveBeenCalledTimes(1)
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  await waitForUpdate(() => expect(panel.element.querySelector('.cup-rank-metrics')?.textContent).toContain('Cup score12,500'))
  expect(panel.element.querySelector('[data-action="cup-board-publish"]')).toBeNull()
  expect(cloud.publishCupResult).not.toHaveBeenCalled()
  expect(panel.element.querySelector('[data-action="cup-board-withdraw"]')).toBeNull()
  panel.cleanup()
})


it('browses archived weekly standings without a claim button', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.UTC(2026, 11, 7)
    vi.setSystemTime(now)
    const week = now / 86400000
    const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
    const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row }))
    const claim = vi.fn(async () => ({ entries: [row], personalBest: row, weeklyReward: 'blue:world-cup-racer' }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, claimWeeklyCupReward: claim } as unknown as CloudProgressPort
    const panel = createCupLeaderboardPanel(cloud, 'weekly-v2')
    await waitForUpdate(() => expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.disabled).toBe(false))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.click()
      await waitForUpdate(() => expect(load).toHaveBeenCalledWith('weekly-v2', 'normal', expect.any(AbortSignal), week - 7))
    expect(panel.element.querySelector('[data-action="cup-week-claim"]')).toBeNull()
    expect(panel.element.querySelector('[data-action="cup-board-legacy-weekly"]')).toBeNull()
    expect(panel.element.querySelector('[data-action="cup-board-withdraw"]')).toBeNull()
    expect(panel.element.querySelector('[aria-label="Cup difficulty"]')).toBeNull()
    expect(claim).not.toHaveBeenCalled()
    panel.cleanup()
  } finally { vi.useRealTimers() }
})

it('allows retry after a failed read without exposing result mutations', async () => {
  const row = { name: 'Test', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
  const load = vi.fn()
    .mockRejectedValueOnce(new Error('Leaderboard read failed.'))
    .mockResolvedValueOnce({ ranking: CUP_RANKING, entries: [row], personalBest: row })
  const withdraw = vi.fn()
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, withdrawCupResult: withdraw } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  try {
    await waitForUpdate(() => expect(panel.element.textContent).toContain('Leaderboard read failed.'))
    const retry = panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')
    expect(retry?.hidden).toBe(false)
    retry?.click()
    await waitForUpdate(() => expect(panel.element.querySelector('.cup-rank-metrics')?.textContent).toContain('Cup score'))
    expect(panel.element.querySelector('[data-action="cup-board-withdraw"]')).toBeNull()
    expect(withdraw).not.toHaveBeenCalled()
  } finally { panel.cleanup() }
})

it.each(['classic-v2', 'curated-v2'])('opens a single %s time board without difficulty controls', async board => {
  const row = { name: 'Test', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [row], personalBest: row }))
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  expect(panel.element.querySelector('select')).toBeNull()
  const choice = panel.element.querySelector<HTMLButtonElement>(`[data-action="cup-board-${board}"]`)
  await waitForUpdate(() => expect(choice?.disabled).toBe(false))
  choice?.click()
  expect(choice?.getAttribute('aria-pressed')).toBe('true')
  expect(panel.element.querySelector('[aria-label="Cup difficulty"]')).toBeNull()
  await waitForUpdate(() => expect(load).toHaveBeenCalledWith(board, 'normal', expect.any(AbortSignal), undefined))
  panel.cleanup()
})

it('renders equal rounded scores with separate exact-time ranks and ignores local placement points', async () => {
  const first = { name: 'Fast', car: 'red' as const, points: 18, timeMs: 60000, mine: false }
  const second = { name: 'Slow', car: 'blue' as const, points: 30, timeMs: 60001, mine: true }
  const tied = { ...second, name: 'Tied', points: 6, mine: false }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [first, second, tied], personalBest: second,
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  await waitForUpdate(() => expect(panel.element.querySelectorAll('.cup-track-row')).toHaveLength(3))
  expect([...panel.element.querySelectorAll('.cup-track-name')].map(node => node.textContent)).toEqual(['1. Fast · red', '2. Slow (You) · blue', '2. Tied · blue'])
  expect(panel.element.textContent).toContain('16,666 score')
  panel.cleanup()
})

it('shows anonymous dedicated Cup finishes in top and nearby standings without a moderation action', async () => {
  const mine = { name: 'Me', car: 'red', points: 30, timeMs: 90_000, mine: true } as const
  const first = { ...mine, name: 'First', timeMs: 70_000, mine: false }
  const tied = { ...first, name: 'Tied', timeMs: 80_000, moderation: { entryId: '1'.repeat(64), revision: '2'.repeat(64) } }
  const anonymous = { ...first, name: 'Anonymous racer', points: 0, timeMs: 80_000 }
  const cloud = { snapshot: () => ({ userId: '123' }), moderateCupEntry: vi.fn(), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [first, tied, anonymous, mine], personalBest: mine, personalRank: 4, totalPlayers: 4,
    neighbors: [{ ...tied, rank: 2 }, { ...anonymous, rank: 2 }],
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'weekly-v2')
  try {
    const top = panel.element.querySelector('[aria-label="World Cup top 25"]')
    const nearby = panel.element.querySelector('[aria-label="Racers near your rank"]')
    await waitForUpdate(() => expect(panel.element.querySelector('.cup-rank-number')?.textContent).toBe('#4'))
    expect(panel.element.querySelector('.cup-personal-rank')?.textContent).toContain('4 racers')
    expect(top?.textContent).toContain('2. Tied')
    expect(nearby?.textContent).toContain('4. Me (You)')
    const anonymousRows = [...panel.element.querySelectorAll('.cup-track-row')].filter(row => row.textContent?.includes('Anonymous racer'))
    expect(anonymousRows).toHaveLength(2)
    for (const row of anonymousRows) {
      expect(row.textContent).toContain('2. Anonymous racer')
      expect(row.textContent).toContain('12,500 score')
      expect(row.querySelector('[data-action="cup-moderate-entry"]')).toBeNull()
    }
  } finally { panel.cleanup() }
})

it('does not present an older server points-first board as a time-ranked leaderboard', async () => {
  const row = { name: 'Old', car: 'red' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({ entries: [row], personalBest: row })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  await waitForUpdate(() => expect(panel.element.textContent).toContain('Leaderboard scoring update pending'))
  expect(panel.element.querySelectorAll('.cup-track-row')).toHaveLength(0)
  panel.cleanup()
})

it('shows worldwide rank even outside the top 25', async () => {
  const row = { name: 'Me', car: 'blue' as const, points: 30, timeMs: 108150, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [], personalBest: row, personalRank: 1576, totalPlayers: 12480,
    neighbors: [{ ...row, name: 'Ahead', mine: false, rank: 1575, timeMs: 108140 }],
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  await waitForUpdate(() => expect(panel.element.textContent).toContain('#1,576'))
  expect(panel.element.textContent).toContain('12,480 racers')
  expect(panel.element.textContent).toContain('1,575. Ahead')
  expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-board-load"]')?.hidden).toBe(true)
  panel.cleanup()
})

describe('Weekly Cup hero rank', () => {
  const week = Date.UTC(2026, 10, 30) / 86400000
  const row = { name: 'Me', car: 'blue' as const, points: 30, timeMs: 80000, mine: true }
  function hero() {
    const modal = document.createElement('div')
    modal.innerHTML = `<button class="cup-featured" data-week="${week}"><strong class="cup-featured-rank">—</strong><small class="cup-featured-rank-label">World rank</small></button>`
    return modal
  }
  const precise = { ...row, timeMs: 60_001, timeMicros: 60_001_470 }
  it.each([
    { personalBest: row, personalRank: 1576, entries: [], expected: '#1,576' },
    { personalBest: row, entries: [{ ...row, mine: false, timeMs: 70000 }, { ...row, mine: false }, row], expected: '#2' },
    { personalBest: precise, entries: [{ ...precise, mine: false, timeMicros: 60_001_020 }, precise], expected: '#2' },
    { personalBest: precise, entries: [{ ...precise, mine: false }, precise], expected: '#1' },
    { personalBest: null, entries: [], expected: 'Unranked' },
  ])('shows active weekly hero rank $expected', async ({ expected, ...result }) => {
    const modal = hero()
    const load = vi.fn(async () => ({ ranking: CUP_RANKING, ...result }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    try {
      await waitForUpdate(() => expect(modal.querySelector('.cup-featured-rank')?.textContent).toBe(expected))
      expect(load).toHaveBeenCalledExactlyOnceWith('weekly-v2', 'normal', expect.any(AbortSignal), week)
      expect(modal.querySelector('.cup-featured-rank-label')?.textContent).toBe('World rank')
    } finally { cleanup() }
  })

  it.each(['cup-featured', 'cup-event-overview'])('uses the rank-only Cup request for %s', async surface => {
    const modal = hero()
    const event = modal.firstElementChild
    if (!event) throw new Error('Missing weekly event rank fixture')
    event.className = surface
    const cupRank = vi.fn(async () => ({ ranking: CUP_RANKING, rank: 1576 }))
    const cupLeaderboard = vi.fn()
    const cloud = { snapshot: () => ({ userId: '123' }), cupRank, cupLeaderboard } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    try {
      await waitForUpdate(() => expect(modal.querySelector('.cup-featured-rank')?.textContent).toBe('#1,576'))
      expect(cupRank).toHaveBeenCalledExactlyOnceWith('weekly-v2', 'normal', expect.any(AbortSignal), week)
      expect(cupLeaderboard).not.toHaveBeenCalled()
    } finally { cleanup() }
  })

  it('displays the preloaded rank without a duplicate network request', () => {
    const modal = hero()
    const cupRank = vi.fn()
    const cloud = { snapshot: () => ({ userId: '123' }), cupRank } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud, { week, status: 'ready',
      configuration: { schemaVersion: 1, source: 'published', revision: 'a'.repeat(64), snapshot: weeklyCup(week) },
      courses: [], rank: 1 })
    try {
      expect(modal.querySelector('.cup-featured-rank')?.textContent).toBe('#1')
      expect(cupRank).not.toHaveBeenCalled()
    } finally { cleanup() }
  })

  it('does not treat a failed leaderboard read as unranked', async () => {
    const modal = hero()
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn().mockRejectedValue(new Error('Offline')) } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    try {
      await waitForUpdate(() => expect(modal.textContent).toContain('Rank unavailable'))
      expect(modal.textContent).not.toContain('Unranked')
    } finally { cleanup() }
  })

  it('does not fetch rank for a disconnected account', () => {
    const modal = hero()
    const load = vi.fn()
    const cloud = { snapshot: () => ({ userId: '123' }), requiresReconnect: () => true, cupLeaderboard: load } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    expect(modal.textContent).toContain('Connect to rank')
    expect(load).not.toHaveBeenCalled()
    cleanup()
  })

  it('cancels the read when leaving the hub and ignores late results', async () => {
    const modal = hero()
    let finish: (value: unknown) => void = () => {}
    const load = vi.fn((_board: string, _difficulty: string, _signal: AbortSignal, _week: number) => new Promise(resolve => { finish = resolve }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    cleanup()
    const signal = load.mock.calls[0]?.[2]
    if (!signal) throw new Error('Missing leaderboard cancellation signal')
    expect(signal.aborted).toBe(true)
    finish({ ranking: CUP_RANKING, entries: [row], personalBest: row })
    await Promise.resolve()
    expect(modal.textContent).not.toContain('#1')
  })

  it('cancels the rank-only request when leaving the hub', async () => {
    const modal = hero()
    let finish: (value: unknown) => void = () => {}
    const cupRank = vi.fn((_board: string, _difficulty: string, _signal: AbortSignal, _week: number) => new Promise(resolve => { finish = resolve }))
    const cloud = { snapshot: () => ({ userId: '123' }), cupRank } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    cleanup()
    const signal = cupRank.mock.calls[0]?.[2]
    if (!signal) throw new Error('Missing rank cancellation signal')
    expect(signal.aborted).toBe(true)
    finish({ ranking: CUP_RANKING, rank: 1 })
    await Promise.resolve()
    expect(modal.textContent).not.toContain('#1')
  })

  it('does not display a rank after the connected account changes', async () => {
    const modal = hero()
    let owner = '123'
    let epoch = 1
    let finish: (value: unknown) => void = () => {}
    const cupRank = vi.fn(() => new Promise(resolve => { finish = resolve }))
    const cloud = { snapshot: () => ({ userId: owner }), accountEpoch: () => epoch, cupRank } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    owner = '456'
    epoch++
    owner = '123' // returning to the same account must not revive the earlier request
    epoch++
    finish({ ranking: CUP_RANKING, rank: 1 })
    try {
      await waitForUpdate(() => expect(modal.textContent).toContain('Connect to rank'))
      expect(modal.textContent).not.toContain('#1')
    } finally { cleanup() }
  })
})

describe('Weekly Cup hero podium', () => {
  const week = Date.UTC(2026, 10, 30) / 86400000
  function hero() {
    const modal = document.createElement('div')
    modal.innerHTML = `<div class="cup-event-overview" data-week="${week}"><strong class="cup-featured-rank">—</strong><small class="cup-featured-rank-label">World rank</small><div data-cup-hero-podium></div></div>`
    return modal
  }
  const racer = (name: string, timeMs: number) => ({ name, timeMs, car: 'blue' as const, points: 30, mine: false })

  it('uses one board read for the first three ranked racers and preserves portrait and rank', async () => {
    const modal = hero()
    const first = { ...racer('Fast', 60000), avatar: { car: 'red' as const, rarity: 'Legendary' as const } }
    const second = { ...racer('Second', 70000), avatar: { starterId: 'starter:champion', rarity: 'Common' as const } }
    const cupLeaderboard = vi.fn(async () => ({ ranking: CUP_RANKING,
      entries: [first, second, racer('Third', 90000), racer('Fourth', 95000)],
      personalBest: null }))
    const cupRank = vi.fn()
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard, cupRank } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    try {
      expect(modal.textContent).toContain('Loading standings')
      await waitForUpdate(() => expect(modal.querySelectorAll('.cup-hero-podium-row')).toHaveLength(3))
      expect([...modal.querySelectorAll('.cup-hero-podium-name')].map(node => node.textContent)).toEqual(['Fast', 'Second', 'Third'])
      expect([...modal.querySelectorAll<HTMLElement>('.cup-hero-podium-row')].map(node => node.dataset.podium)).toEqual(['gold', 'silver', 'bronze'])
      expect(modal.querySelector('.cup-hero-podium-row img')?.getAttribute('src')).toBe(racerPortrait('red', 'Legendary'))
      expect(modal.querySelector('[data-podium="silver"] .racer-portrait')?.getAttribute('data-rarity')).toBe('Common')
      expect(modal.querySelector('[data-podium="silver"] img')?.getAttribute('src')).toContain('champion')
      expect(cupLeaderboard).toHaveBeenCalledExactlyOnceWith('weekly-v2', 'normal', expect.any(AbortSignal), week)
      expect(cupRank).not.toHaveBeenCalled()
    } finally { cleanup() }
  })

  it('retains separate accounts with the same display name and tied times', async () => {
    const modal = hero()
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
      ranking: CUP_RANKING, entries: [racer('Racer', 60000), racer('Racer', 60000), racer('Third', 70000)], personalBest: null,
    })) } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    try {
      await waitForUpdate(() => expect(modal.querySelectorAll('.cup-hero-podium-row')).toHaveLength(3))
      expect([...modal.querySelectorAll('.cup-hero-podium-rank')].map(node => node.textContent)).toEqual(['#1', '#1', '#3'])
    } finally { cleanup() }
  })

  it.each([
    { result: { ranking: CUP_RANKING, entries: [], personalBest: null }, message: 'No published results yet.' },
    { result: { entries: [racer('Old', 60000)], personalBest: null }, message: 'Standings unavailable.' },
  ])('handles empty or unsupported standings', async ({ result, message }) => {
    const modal = hero()
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => result) } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud)
    try {
      await waitForUpdate(() => expect(modal.textContent).toContain(message))
      expect(modal.querySelectorAll('.cup-hero-podium-row')).toHaveLength(0)
    } finally { cleanup() }
  })

  it('shows cached rank immediately and ignores results after cleanup', async () => {
    const modal = hero()
    let finish: (value: unknown) => void = () => {}
    const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(() => new Promise(resolve => { finish = resolve })) } as unknown as CloudProgressPort
    const cleanup = attachWeeklyCupHeroRank(modal, cloud, { week, status: 'ready',
      configuration: { schemaVersion: 1, source: 'published', revision: 'a'.repeat(64), snapshot: weeklyCup(week) },
      courses: [], rank: 2 })
    expect(modal.querySelector('.cup-featured-rank')?.textContent).toBe('#2')
    cleanup()
    finish({ ranking: CUP_RANKING, entries: [racer('Late', 60000)], personalBest: null })
    await Promise.resolve()
    expect(modal.querySelector('.cup-hero-podium-row')).toBeNull()
  })
})

it('opens the Cup report controls and reloads after a server-side block', async () => {
  const target = { entryId: 'a'.repeat(64), revision: 'b'.repeat(64) }
  const row = { name: 'Public Racer', car: 'red' as const, points: 30, timeMs: 80000, mine: false, moderation: target }
  const load = vi.fn()
    .mockResolvedValueOnce({ ranking: CUP_RANKING, entries: [row], personalBest: null })
    .mockResolvedValueOnce({ ranking: CUP_RANKING, entries: [{ ...row, name: 'Hidden racer', moderation: undefined }], personalBest: null })
  const moderateCupEntry = vi.fn(async () => {})
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, moderateCupEntry } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'curated-v2')
  const click = (action: string) => panel.element.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
  try {
    await waitForUpdate(() => expect(panel.element.textContent).toContain('Public Racer'))
    click('cup-moderate-entry')
    click('cup-report-send')
    await waitForUpdate(() => expect(moderateCupEntry).toHaveBeenCalledWith({ board: 'curated-v2', difficulty: 'normal' }, target,
      { type: 'report', kind: 'cup-entry', reason: 'harassment' }))
    await waitForUpdate(() => expect(panel.element.textContent).toContain('Report sent'))
    click('cup-moderate-entry')
    click('cup-block-racer')
    await waitForUpdate(() => expect(panel.element.textContent).toContain('Hidden racer'))
    expect(moderateCupEntry).toHaveBeenLastCalledWith({ board: 'curated-v2', difficulty: 'normal' }, target, { type: 'block' })
    expect(panel.element.querySelector('[data-action="cup-moderate-entry"]')).toBeNull()
  } finally { panel.cleanup() }
})

it('keeps the personal block list in a collapsed secondary section and still allows unblocking', async () => {
  const key = 'd'.repeat(64)
  const listBlockedCreators = vi.fn(async () => [{ key, name: 'Blocked Racer' }])
  const unblockPublicCreator = vi.fn(async () => {})
  const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [], personalBest: null }))
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: load, listBlockedCreators, unblockPublicCreator } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'curated-v2')
  try {
    const disclosure = panel.element.querySelector<HTMLDetailsElement>('.cup-community-safety')
    const manage = disclosure?.querySelector<HTMLButtonElement>('[data-action="cup-manage-blocks"]')
    if (!disclosure || !manage) throw new Error('Missing secondary block controls')
    expect(disclosure.open).toBe(false)
    expect(disclosure.hidden).toBe(false)
    expect(listBlockedCreators).not.toHaveBeenCalled()
    await waitForUpdate(() => expect(manage.disabled).toBe(false))
    disclosure.open = true
    manage.click()
    await waitForUpdate(() => expect(disclosure.textContent).toContain('Blocked Racer'))
    const unblock = disclosure.querySelector<HTMLButtonElement>('[data-action="cup-unblock-racer"]')
    if (!unblock) throw new Error('Missing unblock control')
    await waitForUpdate(() => expect(unblock.disabled).toBe(false))
    unblock.click()
    await waitForUpdate(() => expect(unblockPublicCreator).toHaveBeenCalledWith(key))
  } finally { panel.cleanup() }
})


it('renders static earned portraits, preserves full long names and falls back on image failure', async () => {
  const row = { name: 'FreddieMercurycolossal42', car: 'yellow' as const, points: 30, timeMs: 80000, mine: true,
    avatar: { car: 'blue' as const, rarity: 'Legendary' as const } }
  const other = { name: 'Émile', car: 'yellow' as const, points: 30, timeMs: 90000, mine: false }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [row, other], personalBest: row,
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'classic-v2')
  try {
    await waitForUpdate(() => expect(panel.element.querySelectorAll('.cup-track-row .cup-leaderboard-avatar')).toHaveLength(2))
    const portraits = panel.element.querySelectorAll<HTMLElement>('.cup-track-row .cup-leaderboard-avatar')
    const picture = portraits[0]?.querySelector('img')
    expect(picture?.getAttribute('src')).toBe(racerPortrait('blue', 'Legendary'))
    expect(picture?.getAttribute('src')).not.toBe(racerArtwork('blue', 'Legendary'))
    expect(portraits[0]?.dataset.rarity).toBe('Legendary')
    expect(portraits[1]?.textContent).toBe('É')
    expect(portraits[1]?.getAttribute('aria-hidden')).toBe('true')
    expect(panel.element.querySelector<HTMLElement>('.cup-track-name')?.title).toBe(`1. ${row.name} (You)`)
    expect(panel.element.querySelector('.cup-racer-name')?.textContent).toContain(row.name)
    expect(panel.element.querySelector('.cup-racer-time')?.textContent).toContain('01:20.000')
    picture?.dispatchEvent(new Event('error'))
    expect(portraits[0]?.textContent).toBe('F')
    expect(portraits[0]?.dataset.rarity).toBeUndefined()
  } finally { panel.cleanup() }
})


it('uses a dedicated portrait for every car and both artwork variants', () => {
  const urls = new Set<string>()
  for (const car of ['blue', 'red', 'green', 'yellow'] as const) {
    for (const rarity of ['Common', 'Legendary'] as const) {
      const url = racerPortrait(car, rarity)
      expect(url).not.toBe(racerArtwork(car, rarity))
      urls.add(url)
    }
    expect(racerPortrait(car, 'Rare')).toBe(racerPortrait(car, 'Common'))
    expect(racerPortrait(car, 'Super Rare')).toBe(racerPortrait(car, 'Common'))
  }
  expect(urls.size).toBe(8)
})

it('opens the advanced board and still browses its predecessor before nominal rollover', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const week = WEEKLY_CUP_START + 14
  vi.setSystemTime(weeklyCup(week).startsAt + 86400000)
  const snapshot = weeklyCup(week + 7)
  const currentWeeklyCupConfiguration = vi.fn(async () => ({
    schemaVersion: 1, revision: 'a'.repeat(64), source: 'published', snapshot,
    effectiveWindow: { startsAt: Date.now(), endsAt: snapshot.endsAt },
  }))
  const load = vi.fn(async () => ({ ranking: CUP_RANKING, entries: [], personalBest: null }))
  const panel = createCupLeaderboardPanel({ snapshot: () => ({ userId: '123' }), currentWeeklyCupConfiguration,
    cupLeaderboard: load } as unknown as CloudProgressPort)
  try {
    await waitForUpdate(() => expect(load).toHaveBeenCalledWith('weekly-v2', 'normal', expect.any(AbortSignal), week + 7))
    await waitForUpdate(() => expect(panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.disabled).toBe(false))
    panel.element.querySelector<HTMLButtonElement>('[data-action="cup-week-previous"]')?.click()
    await waitForUpdate(() => expect(load).toHaveBeenCalledWith('weekly-v2', 'normal', expect.any(AbortSignal), week))
  } finally { panel.cleanup(); vi.useRealTimers() }
})

it.each([
  { rank: 1, tone: 'gold', headline: 'Cup leader' },
  { rank: 2, tone: 'silver', headline: 'Second place' },
  { rank: 3, tone: 'bronze', headline: 'Third place' },
  { rank: 27, tone: 'field', headline: 'Keep climbing' },
])('presents rank $rank with its own championship identity', async ({ rank, tone, headline }) => {
  const row = { name: 'JulienQC', car: 'green' as const, points: 30, timeMs: 116916, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [], personalBest: row, personalRank: rank, totalPlayers: 30,
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  try {
    await waitForUpdate(() => expect(panel.element.querySelector('.cup-rank-headline')?.textContent).toBe(headline))
    const hero = panel.element.querySelector<HTMLElement>('.cup-personal-rank')
    expect(hero?.dataset.podium).toBe(tone)
    expect(hero?.textContent).toContain(`#${rank}`)
    expect(hero?.textContent).toContain('JulienQC')
    expect(hero?.textContent).toContain('8,553')
    expect(hero?.textContent).toContain('01:56.916')
    expect(Boolean(hero?.querySelector('.cup-rank-crown'))).toBe(rank === 1)
  } finally { panel.cleanup() }
})

it('celebrates the first racer without a misleading top 100 percent label', async () => {
  const row = { name: 'Solo', car: 'green' as const, points: 30, timeMs: 80000, mine: true }
  const cloud = { snapshot: () => ({ userId: '123' }), cupLeaderboard: vi.fn(async () => ({
    ranking: CUP_RANKING, entries: [row], personalBest: row, personalRank: 1, totalPlayers: 1,
  })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud)
  try {
    await waitForUpdate(() => expect(panel.element.textContent).toContain('First to set a record'))
    expect(panel.element.textContent).not.toContain('Top 100%')
    expect(panel.element.querySelector('.cup-track-row')?.getAttribute('data-podium')).toBe('gold')
    expect(panel.element.querySelector('.cup-racer-car-art')?.getAttribute('src')).toBeTruthy()
    expect(panel.element.querySelector('[data-action="cup-week-previous"]')?.getAttribute('aria-label')).toBe('Previous week')
  } finally { panel.cleanup() }
})

it('renders the server-recorded tuning on the board and personal best without inventing historical builds', async () => {
  const old = { name: 'Past racer', car: 'red' as const, points: 30, timeMs: 70000, mine: false }
  const playerTuning = { revision: TUNED_CUP_TUNING_REVISION, allocation: { ...DEFAULT_PLAYER_BUILDS.red, speed: 7, acceleration: 3 } }
  const mine = { ...old, name: 'Test', timeMs: 80000, mine: true, playerTuning }
  const cloud = { snapshot: () => ({ userId: '123' }),
    cupLeaderboard: vi.fn(async () => ({ ranking: CUP_RANKING, entries: [old, mine], personalBest: mine })) } as unknown as CloudProgressPort
  const panel = createCupLeaderboardPanel(cloud, 'weekly-v2')
  await waitForUpdate(() => expect(panel.element.querySelectorAll('.cup-racer-tuning')).toHaveLength(2))
  for (const tuning of panel.element.querySelectorAll('.cup-racer-tuning'))
    expect(tuning.textContent).toBe('SPD 7 · ACC 3 · HND 5 · BRK 5 · OFF 5')
  expect(panel.element.querySelector('.cup-track-row')?.querySelector('.cup-racer-tuning')).toBeNull()
  panel.cleanup()
})
