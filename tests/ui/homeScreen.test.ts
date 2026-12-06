// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { AppSnapshot } from '@/application/appState'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
import { createHomeScreen } from '@/ui/screens/homeScreen'
import { applySessionTitleArtwork } from '@/ui/components/titlePresentation'

const track = createStarterTrack(asTrackId('starter'), 1)
const state: AppSnapshot = {
  mode: 'home', paused: false, overlay: { type: 'none' }, tracks: [track], currentTrack: track,
  editor: createEditorState(track.points, track.trees),
  preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  editorUi: { tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: 48 }, grid: false,
    cameraRequest: null, selectedCrossing: null, selectedPoint: null },
  scoresByTrack: {}, notice: null, raceAgainTrackName: 'City Sprint',
}

describe('home screen', () => {
  it('uses the session startup artwork on every home rebuild, without rerolling', () => {
    const root = document.createElement('div')
    const chosen = applySessionTitleArtwork(root)
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }
    const random = vi.spyOn(Math, 'random')
    try {
      for (let i = 0; i < 4; i++) {
        const home = createHomeScreen(state, actions)
        root.replaceChildren(home)
        expect(root.style.getPropertyValue('--session-artwork-image')).toBe(`url("${chosen}")`)
        expect(home.querySelector<HTMLElement>('.home-artwork')?.closest('.home-screen')).toBe(home)
        expect(home.querySelector<HTMLElement>('.home-artwork')?.style.backgroundImage).toBe('')
      }
      expect(random).not.toHaveBeenCalled()
    } finally {
      random.mockRestore()
    }
  })

  it('keeps racing primary and exposes the available navigation and update actions', () => {
    const race = vi.fn()
    const raceAgain = vi.fn()
    const edit = vi.fn()
    const nearby = vi.fn()
    const discover = vi.fn()
    const cup = vi.fn()
    const options = vi.fn()
    const updates = vi.fn()
    const screen = createHomeScreen(state, { race, raceAgain, edit, nearby, discover, cup, options, updates })

    expect(screen.classList.contains('tf-menu')).toBe(true)
    expect(screen.querySelector('[aria-label="Race"] [data-action="race"]')?.classList.contains('tf-menu-action--secondary')).toBe(true)
    expect(screen.querySelector('[aria-label="Race"] [data-action="race-again"]')?.classList.contains('tf-menu-action--primary')).toBe(true)
    expect(screen.querySelector('[aria-label="Race"] > button:first-child')?.getAttribute('data-action')).toBe('race-again')
    const raceAgainAction = screen.querySelector('[aria-label="Race"] [data-action="race-again"]')
    expect(raceAgainAction?.getAttribute('aria-label')).toBe('Race again · City Sprint')
    expect(raceAgainAction?.querySelector('.home-race-again-label')?.textContent).toBe('Race again')
    expect(raceAgainAction?.querySelector('.home-race-again-track')?.textContent).toBe('City Sprint')
    const navigation = screen.querySelector('nav[aria-label="Main menu"]')
    expect(navigation?.querySelectorAll(':scope > button')).toHaveLength(6)
    expect(navigation?.querySelector('[data-action="discover"]')?.textContent).toBe('Discover')
    expect(navigation?.querySelector('[data-action="nearby"]')?.textContent).toBe('Multiplayer')
    expect(navigation?.closest('[data-material]')).toBeNull()
    expect(screen.querySelectorAll('.tf-menu-dock')).toHaveLength(1)
    expect(screen.textContent).toContain(track.name)

    for (const [action, callback] of Object.entries({ race, 'race-again': raceAgain, editor: edit, nearby, discover, 'arcade-cup': cup, options, 'open-updates': updates })) {
      screen.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
      expect(callback).toHaveBeenCalledOnce()
    }
  })

  it('shows a header trophy only for available quests and marks unredeemed daily or weekly rewards', () => {
    const quests = vi.fn()
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), quests }
    const now = Date.UTC(2026, 10, 23)
    let ledger = newQuestLedger(now)
    const render = () => createHomeScreen({ ...state, quests: { ledger, error: null } }, actions)
    const empty = render()
    const trophy = empty.querySelector<HTMLButtonElement>('header [data-action="quests"]')
    expect(trophy?.getAttribute('aria-label')).toBe('Quests')
    expect(trophy?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(empty.querySelector('nav [data-action="quests"]')).toBeNull()
    expect(empty.querySelector('.home-quest-badge')).toBeNull()
    trophy?.click()
    expect(quests).toHaveBeenCalledOnce()

    for (const trackId of ['one', 'two', 'three']) {
      ledger = advanceQuests(ledger, now, { kind: 'build', trackId })
    }
    const ready = render()
    expect(ready.querySelector('.home-quest-badge')?.textContent).toBe('!')
    expect(ready.querySelector('[data-action="quests"]')?.getAttribute('aria-label')).toBe('Quests · 2 rewards ready to redeem')
    ledger = claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' }, () => 0)
    const weekly = render()
    expect(weekly.querySelector('.home-quest-badge')?.textContent).toBe('!')
    expect(weekly.querySelector('[data-action="quests"]')?.getAttribute('aria-label')).toBe('Quests · 1 reward ready to redeem')
    ledger = claimQuestReward(ledger, now, { period: 'weekly', periodId: ledger.weekly.id, reward: 'build' }, () => 0)
    const redeemed = render()
    expect(redeemed.querySelector('.home-quest-badge')).toBeNull()
    expect(redeemed.querySelector('[data-action="quests"]')?.getAttribute('aria-label')).toBe('Quests')
    expect(createHomeScreen(state, actions).querySelector('[data-action="quests"]')).toBeNull()
    expect(createHomeScreen({ ...state, quests: { ledger, error: null } }, {
      race: actions.race, raceAgain: actions.raceAgain, edit: actions.edit, options: actions.options,
    }).querySelector('[data-action="quests"]')).toBeNull()
  })

  it('omits optional routes when their actions are unavailable', () => {
    const screen = createHomeScreen({ ...state, raceAgainTrackName: undefined }, { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() })
    expect(screen.querySelector('[data-action="race-again"]')).toBeNull()
    expect(screen.querySelector('[data-action="race"]')?.classList.contains('tf-menu-action--primary')).toBe(true)
    expect(screen.querySelector('[data-action="discover"]')).toBeNull()
    expect(screen.querySelector('[data-action="nearby"]')).toBeNull()
    expect(screen.querySelector('[data-action="arcade-cup"]')).toBeNull()
    expect(screen.querySelector('[data-action="open-updates"]')).toBeNull()
  })
})

it('layers only an owned and equipped podium racer over the home artwork', () => {
  const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }
  const render = (ownedOutfits: string[], equippedOutfits: { blue: string }) => createHomeScreen({ ...state,
    quests: { ledger: newQuestLedger(0), error: null, ownedOutfits, equippedOutfits } }, actions)
  expect(render(['blue:podium-racer'], { blue: 'blue:podium-racer' }).querySelector('.home-racer-avatar')).not.toBeNull()
  expect(render([], { blue: 'blue:podium-racer' }).querySelector('.home-racer-avatar')).toBeNull()
  expect(render(['blue:world-cup-racer'], { blue: 'blue:world-cup-racer' }).querySelector('.home-racer-avatar')).toBeNull()
})
