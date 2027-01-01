// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { playerProgress } from '@/ui/admin/playerProgress'

describe('admin player progression summary', () => {
  it('renders driver level and accurate daily and weekly quest targets', () => {
    const view = playerProgress({
      driverProgress: { totalXp: 1240, mastery: {} },
      quests: {
        daily: { counts: { build: 1, finish: 2, win: 1, multiplayer: 0, ghost: 1 }, claimed: ['build'] },
        weekly: { counts: { build: 2, finish: 9, win: 3, multiplayer: 2, ghost: 1 }, claimed: [] },
      },
    })

    expect(view.textContent).toContain('Level 1')
    expect(view.textContent).toContain('Driver progression')
    expect(view.textContent).toContain('Build a track')
    expect(view.textContent).toContain('Finish multiplayer races')
    const dailyFinish = [...view.querySelectorAll<HTMLProgressElement>('progress')].find(item => item.getAttribute('aria-label') === 'Finish races or score in verified Drift daily progress')
    const weeklyFinish = [...view.querySelectorAll<HTMLProgressElement>('progress')].find(item => item.getAttribute('aria-label') === 'Finish races or score in verified Drift weekly progress')
    expect(dailyFinish?.max).toBe(3)
    expect(weeklyFinish?.max).toBe(15)
    expect(view.querySelectorAll('img')).toHaveLength(0)
  })

  it('shows verified card and owned outfit artwork with catalog labels', () => {
    const view = playerProgress({
      racerCards: [{ week: PODIUM_CUP_START, car: 'blue', rank: 1, entrants: 40, revealed: true }],
      ownedOutfits: ['blue:s1-legendary', 'yellow:podium-racer'],
      seasonalProgress: [{ id: 'event', fingerprint: 'revision', count: 3, completed: true,
        avatarReward: { outfitId: 'yellow:podium-racer', label: 'Winter podium', rarity: 'Legendary' } }],
    })

    expect(view.textContent).toContain('Legendary')
    expect(view.textContent).toContain('Winter podium')
    expect(view.textContent).toContain('owned outfits')
    expect([...view.querySelectorAll('img')].map(image => image.alt)).toEqual([
      'Blue Legendary racer card', 'Blue racer outfit', 'Yellow racer outfit',
    ])
    expect([...view.querySelectorAll('img')].every(image => image.src.length > 0)).toBe(true)
  })

  it('does not fabricate card or outfit artwork for malformed or absent values', () => {
    const view = playerProgress({
      racerCards: [{ week: 1, car: 'purple', rank: 0, entrants: 0, revealed: false }],
      ownedOutfits: ['unknown', 'blue:default'],
    })

    expect(view.querySelectorAll('img')).toHaveLength(0)
    expect(view.textContent).not.toContain('Legendary racer card')
  })
})

