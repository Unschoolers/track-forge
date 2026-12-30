// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ArcadeBoard, ArcadeKind } from '@/domain/playground/arcade'
import { arcadeStandings } from '@/ui/playground/arcadeStandings'
import { menuState } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const board: ArcadeBoard = { revision: 'live', entries: [
  { name: 'First', mine: false, car: 'red', timeMs: 1001, count: 9, distance: 1.5 },
  { name: 'Second', mine: true, car: 'green', timeMs: 2002, count: 8, distance: 2.5 },
  { name: 'Third', mine: false, car: 'blue', timeMs: 3003, count: 7, distance: 3.5 },
  { name: 'Fourth', mine: false, car: 'yellow', timeMs: 4004, count: 6, distance: 4.5 },
] }

const examples: [ArcadeKind, string[]][] = [
  ['time-bomb', ['1.001s', '2.002s', '3.003s']],
  ['coin-rush', ['9 coins', '8 coins', '7 coins']],
  ['precision-jump', ['1.50 units', '2.50 units', '3.50 units']],
]

describe('Arcade shared leaderboard podium', () => {
  it.each(examples)('uses server order and game scores for %s, and discloses full rankings', (kind, scores) => {
    const state = menuState()
    const standings = arcadeStandings(kind, { ...state, preferences: { ...state.preferences, profileAvatarId: 'starter:champion' } })
    const { section } = standings
    const rows = requireFixture(section.querySelector<HTMLOListElement>('ol'))
    const action = requireFixture(section.querySelector<HTMLButtonElement>('[data-action="arcade-leaderboard"]'))
    expect(section.textContent).toContain('Loading standings…')
    expect(action.disabled).toBe(true)
    standings.show(board)
    expect(action.disabled).toBe(false)
    expect(section.querySelector('.cup-hero-podium-heading')?.textContent).toBe('Current leaders')
    expect([...section.querySelectorAll('.cup-hero-podium-name')].map(row => row.textContent)).toEqual(['First', 'Second', 'Third'])
    expect([...section.querySelectorAll('.cup-hero-podium-score')].map(row => row.textContent)).toEqual(scores)
    expect([...section.querySelectorAll<HTMLElement>('.cup-hero-podium-row')].map(row => row.dataset.podium)).toEqual(['gold', 'silver', 'bronze'])
    expect(section.querySelectorAll('.cup-hero-podium-row img')).toHaveLength(1)
    expect(section.querySelector('.arcade-rank')?.textContent).toBe('Your rank#2')
    expect(section.querySelector<HTMLElement>('.arcade-personal')?.hidden).toBe(true)
    expect(rows.hidden).toBe(true)
    expect(action.getAttribute('aria-expanded')).toBe('false')
    expect(action.getAttribute('aria-controls')).toBe(rows.id)
    action.click()
    expect(rows.hidden).toBe(false)
    expect(section.querySelector<HTMLElement>('.cup-hero-podium')?.hidden).toBe(true)
    expect(section.querySelector<HTMLElement>('.arcade-personal')?.hidden).toBe(false)
    expect(action.getAttribute('aria-expanded')).toBe('true')
    expect(rows.querySelectorAll('.cup-track-row')).toHaveLength(4)
    expect(rows.textContent).toContain('Fourth')
    action.click()
    expect(rows.hidden).toBe(true)
    expect(section.querySelector<HTMLElement>('.cup-hero-podium')?.hidden).toBe(false)
    expect(action.getAttribute('aria-label')).toBe('Show full leaderboard')
    standings.show(board)
    expect(section.querySelectorAll('.arcade-rank')).toHaveLength(1)
  })

  it('keeps an unranked personal best outside the podium, including when the board is empty', () => {
    const { section, show, showStatus } = arcadeStandings('time-bomb', menuState())
    showStatus('Leaderboard unavailable.')
    expect(section.textContent).toContain('Leaderboard unavailable.')
    show({ revision: 'live', entries: [], best: { car: 'blue', count: 0, timeMs: 1200, distance: 0 } })
    expect(section.textContent).toContain('Be the first to set a score.')
    expect(section.querySelectorAll('.cup-hero-podium-row')).toHaveLength(0)
    expect(section.querySelector('.arcade-own-best')?.textContent).toContain('1.200s')
    show(board)
    expect(section.querySelector('.arcade-own-best')?.children).toHaveLength(0)
  })
})
