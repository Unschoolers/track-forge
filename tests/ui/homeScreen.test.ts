// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { AppSnapshot } from '@/application/appState'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
import { createHomeScreen } from '@/ui/screens/homeScreen'
import { menuRacer, racerArtwork } from '@/presentation/racerArtwork'
import { createCup } from '@/application/race/circuitCup'
import { weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { applySessionTitleArtwork } from '@/ui/components/titlePresentation'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { winterCardArtwork } from '@/presentation/winterArtwork'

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
  it('opens Collection from the main navigation with a new-card indicator', () => {
    const collection = vi.fn()
    const screen = createHomeScreen(state, { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), collection })
    const control = screen.querySelector<HTMLButtonElement>('nav [data-action="collection"]')
    expect(control?.textContent).toBe('Collection')
    expect(control?.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(control?.classList.contains('home-collection-unread')).toBe(false)
    control?.click()
    expect(collection).toHaveBeenCalledOnce()
  })
  it('uses the session startup artwork on every home rebuild, without rerolling', () => {
    const root = document.createElement('div')
    const chosen = applySessionTitleArtwork(root)
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }
    const random = vi.spyOn(Math, 'random')
    try {
      for (let i = 0; i < 2; i++) {
        const home = createHomeScreen(state, actions)
        root.replaceChildren(home)
        expect(root.style.getPropertyValue('--session-artwork-image')).toBe(`url("${chosen}")`)
        expect(applySessionTitleArtwork(root)).toBe(chosen)
        expect(home.querySelector<HTMLElement>('.home-artwork')?.closest('.home-screen')).toBe(home)
        expect(home.querySelector<HTMLElement>('.home-artwork')?.style.backgroundImage).toBe('')
      }
      expect(random).not.toHaveBeenCalled()
    } finally {
      random.mockRestore()
    }
  })

  it('keeps Race and Cup as the two prominent home destinations', () => {
    const race = vi.fn()
    const raceAgain = vi.fn()
    const edit = vi.fn()
    const nearby = vi.fn()
    const discover = vi.fn()
    const cup = vi.fn()
    const options = vi.fn()
    const updates = vi.fn()
    const garage = vi.fn()
    const screen = createHomeScreen(state, { race, raceAgain, edit, nearby, discover, cup, options, updates, garage })

    expect(screen.classList.contains('tf-menu')).toBe(true)
    expect(screen.querySelector('.home-play-modes [data-action="race"]')?.classList.contains('tf-menu-action--secondary')).toBe(true)
    expect(screen.querySelector('[aria-label="Race and Cup"] [data-action="race"]')).toBeNull()
    expect(screen.querySelector('[aria-label="Race and Cup"] [data-action="race-again"]')?.classList.contains('tf-menu-action--primary')).toBe(true)
    expect(screen.querySelector('[aria-label="Race and Cup"] > button:first-child')?.getAttribute('data-action')).toBe('race-again')
    const raceAgainAction = screen.querySelector('[aria-label="Race and Cup"] [data-action="race-again"]')
    expect(raceAgainAction?.getAttribute('aria-label')).toBe('Race again · City Sprint')
    expect(raceAgainAction?.querySelector('.home-race-again-label')?.textContent).toBe('Race again')
    expect(raceAgainAction?.querySelector('.home-race-again-track')?.textContent).toBe('City Sprint')
    expect(screen.querySelector('[aria-label="Race and Cup"] [data-action="arcade-cup"] .home-hero-title')?.textContent).toBe('Cup')
    expect(screen.querySelectorAll('.home-primary-dock .home-hero-icon[aria-hidden="true"]')).toHaveLength(2)
    expect(screen.querySelector('.home-play-modes [data-action="race"]')?.textContent).toBe('Choose track')
  })

  it('preserves secondary navigation, material grouping and action wiring', () => {
    const race = vi.fn()
    const raceAgain = vi.fn()
    const edit = vi.fn()
    const nearby = vi.fn()
    const discover = vi.fn()
    const cup = vi.fn()
    const options = vi.fn()
    const updates = vi.fn()
    const garage = vi.fn()
    const screen = createHomeScreen(state, { race, raceAgain, edit, nearby, discover, cup, options, updates, garage })

    const navigation = screen.querySelector('nav[aria-label="Main menu"]')
    expect(Array.from(navigation?.querySelectorAll(':scope > button') ?? [], button => button.textContent)).toEqual(['Discover', 'Create', 'Garage'])
    const play = screen.querySelector('section[aria-label="Play"]')
    expect(play?.getAttribute('data-ui-surface')).toBe('dense')
    expect(play?.querySelector('[data-ui-surface="glass"]')).toBeNull()
    expect(play?.querySelector('[data-action="nearby"]')?.textContent).toBe('Multiplayer')
    expect(screen.querySelector('header [data-action="options"]')).not.toBeNull()
    expect(screen.querySelector('header [data-action="open-updates"]')).not.toBeNull()
    expect(navigation?.closest('[data-material]')).toBeNull()
    expect(screen.querySelectorAll('.tf-menu-dock')).toHaveLength(1)
    expect(screen.textContent).toContain(track.name)

    for (const [action, callback] of Object.entries({ race, 'race-again': raceAgain, editor: edit, nearby, discover, garage, 'arcade-cup': cup, options, 'open-updates': updates })) {
      screen.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
      expect(callback).toHaveBeenCalledOnce()
    }
  })

  it('shows only the current track name in the home summary, even with Cup progress', () => {
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }
    const screen = createHomeScreen({ ...state, cupProgress: { checkpoint: createCup(), bestPlacement: 1 } }, actions)
    const summary = screen.querySelector('[aria-label="Current track"]')
    expect(Array.from(summary?.children ?? [], child => child.textContent)).toEqual(['CURRENT TRACK', track.name])
    const empty = createHomeScreen({ ...state, currentTrack: null }, actions)
    expect(empty.querySelector('.home-track-name')?.textContent).toBe('No track selected')
  })

  it('names unfinished Cups and keeps racing primary; completed Cups do not offer Resume', () => {
    const resumeCup = vi.fn()
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), resumeCup }
    const checkpoint = createCup()
    const render = (cup: typeof checkpoint) => createHomeScreen({ ...state, cupProgress: { checkpoint: cup, bestPlacement: null } }, actions)
    const screen = render(checkpoint)
    expect(screen.querySelector('[data-action="resume-cup"]')?.getAttribute('aria-label')).toBe('Resume Classic Cup · 0/4 races complete')
    expect(screen.querySelector('.tf-menu-action--primary')?.getAttribute('data-action')).toBe('race-again')
    screen.querySelector<HTMLButtonElement>('[data-action="resume-cup"]')?.click()
    expect(resumeCup).toHaveBeenCalledOnce()
    const complete = { ...checkpoint, index: 3, rounds: [[], [], [], []] }
    expect(render(complete).querySelector('[data-action="resume-cup"]')).toBeNull()
    expect(render(createCup('blue', 'normal', [track.id])).querySelector('[data-action="resume-cup"]')?.getAttribute('aria-label')).toContain('Custom Cup')
    expect(createHomeScreen(state, actions).querySelector('[data-action="resume-cup"]')).toBeNull()
    expect(screen.querySelector('.home-section-title')).toBeNull()
    expect(screen.querySelector('[data-action="options"]')?.textContent).toBe('')
    expect(screen.querySelector('[data-action="options"] svg')).not.toBeNull()
    expect(screen.querySelector('[data-action="options"]')?.getAttribute('aria-label')).toBe('Options')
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

it('offers direct placement only when a racer is equipped and edits the real home artwork', () => {
  const placeRacer = vi.fn(() => true)
  const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), placeRacer }
  expect(createHomeScreen(state, actions).querySelector('[data-action="place-racer"]')).toBeNull()
  const screen = createHomeScreen({ ...state, quests: {
    ledger: newQuestLedger(0), error: null, ownedOutfits: ['blue:podium-racer'],
    equippedOutfits: { blue: 'blue:podium-racer' },
  } }, actions)
  const image = screen.querySelector<HTMLImageElement>('.home-racer-avatar')
  screen.querySelector<HTMLButtonElement>('[data-action="place-racer"]')?.click()
  expect(screen.classList.contains('avatar-placement-active')).toBe(true)
  expect(screen.querySelector('.tf-menu-media .home-racer-avatar')).toBe(image)
  expect(screen.querySelectorAll('.home-racer-avatar')).toHaveLength(1)
  screen.querySelector<HTMLButtonElement>('[data-action="avatar-smaller"]')?.click()
  expect(placeRacer).not.toHaveBeenCalled()
  screen.querySelector<HTMLButtonElement>('[data-action="avatar-done"]')?.click()
  expect(placeRacer).toHaveBeenCalledWith(expect.objectContaining({ scale: expect.closeTo(.65) }))
})

it('offers placement for an equipped racer even when driving a different car', () => {
  const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), placeRacer: vi.fn(() => true) }
  const quests = { ledger: newQuestLedger(0), error: null, ownedOutfits: ['blue:podium-racer'],
    equippedOutfits: { blue: 'blue:podium-racer' } }
  const screen = createHomeScreen({ ...state, preferences: { ...state.preferences, car: 'green' }, quests }, actions)
  expect(menuRacer(quests)).toEqual({ car: 'blue', artwork: racerArtwork('blue', 'Legendary') })
  expect(screen.querySelector<HTMLImageElement>('.home-racer-avatar')?.getAttribute('src')).toBe(racerArtwork('blue', 'Legendary'))
  expect(screen.querySelector('[data-action="place-racer"]')).not.toBeNull()
  const both = { ...quests, ownedOutfits: [...quests.ownedOutfits, 'green:podium-racer'],
    equippedOutfits: { ...quests.equippedOutfits, green: 'green:podium-racer' } }
  expect(menuRacer(both)).toEqual({ car: 'blue', artwork: racerArtwork('blue', 'Legendary') })
  const otherCar = createHomeScreen({ ...state, preferences: { ...state.preferences, car: 'red' }, quests }, actions)
  expect(otherCar.querySelector<HTMLImageElement>('.home-racer-avatar')?.getAttribute('src')).toBe(racerArtwork('blue', 'Legendary'))
  expect(menuRacer({ ...quests, ownedOutfits: [] })).toBeUndefined()
})

it('features the owned Legendary Purple season cutout on Home and clears only its display', () => {
  const outfit = winterCardOutfit('yellow', 'Legendary')
  const placement = { x: .2, y: .65, scale: .45, hidden: false }
  const preferences = { ...state.preferences, car: 'green' as const, avatarPlacements: { home: placement, start: placement } }
  const quests = {
    ledger: newQuestLedger(0), error: null, ownedOutfits: [outfit],
    equippedOutfits: { yellow: outfit },
  }
  const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), placeRacer: vi.fn(() => true) }
  const screen = createHomeScreen({ ...state, preferences, quests }, actions)
  const image = screen.querySelector<HTMLImageElement>('.tf-menu-media .home-racer-avatar')
  expect(image?.getAttribute('src')).toBe(winterCardArtwork('yellow', 'Legendary'))
  expect(image?.style.getPropertyValue('--avatar-x')).toBe('20%')
  expect(image?.style.getPropertyValue('--avatar-y')).toBe('65%')
  expect(image?.style.getPropertyValue('--avatar-scale')).toBe('0.45')
  expect(screen.querySelector('.home-rank')).toBeNull()
  expect(screen.querySelector('[data-action="place-racer"]')).not.toBeNull()

  const cleared = createHomeScreen({ ...state, preferences, quests: { ...quests, equippedOutfits: {} } }, actions)
  expect(cleared.querySelector('.home-racer-avatar')).toBeNull()
  expect(cleared.querySelector('[data-action="place-racer"]')).toBeNull()
  expect(quests.ownedOutfits).toEqual([outfit])
  const featuredAgain = createHomeScreen({ ...state, preferences, quests }, actions)
  expect(featuredAgain.querySelector('.home-racer-avatar')?.getAttribute('src')).toBe(winterCardArtwork('yellow', 'Legendary'))
  expect(createHomeScreen({ ...state, preferences, quests: { ...quests, ownedOutfits: [] } }, actions)
    .querySelector('.home-racer-avatar')).toBeNull()
})

const homeActions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), cup: vi.fn() }

it.each(['blue', 'red', 'green', 'yellow'] as const)('uses the published %s Cup instead of the selected race car', car => {
  const now = Date.UTC(2026, 11, 14, 12)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(now)
    const week = weeklyCupId(now)
    const configuration = { schemaVersion: 1 as const, source: 'published' as const, revision: 'a'.repeat(64),
      snapshot: { ...weeklyCup(week), car }, displayTitle: 'Special championship' }
    const screen = createHomeScreen({ ...state, weeklyCupMenu: { status: 'ready', week, configuration, courses: [] } }, homeActions)
    const cup = screen.querySelector<HTMLElement>('[data-action="arcade-cup"]')
    expect(cup?.dataset.featuredCar).toBe(car)
    expect(cup?.querySelector('.home-hero-subtitle')?.textContent).toBe('Special championship')
  } finally { vi.useRealTimers() }
})

it('uses confirmed cloud paint rotation without pretending to know the event title', () => {
  const now = Date.UTC(2026, 11, 14, 12)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(now)
    const quests = { ledger: newQuestLedger(now), error: null, source: 'cloud' as const, featuredPaintCar: 'green' as const }
    const screen = createHomeScreen({ ...state, quests }, homeActions)
    const cup = screen.querySelector<HTMLElement>('[data-action="arcade-cup"]')
    expect(cup?.dataset.featuredCar).toBe('green')
    expect(cup?.querySelector('.home-hero-subtitle')?.textContent).toBe('Weekly prizes')
    const unknown = createHomeScreen({ ...state, quests: { ...quests, featuredPaintCar: null } }, homeActions)
    expect(unknown.querySelector('[data-action="arcade-cup"]')?.hasAttribute('data-featured-car')).toBe(false)
  } finally { vi.useRealTimers() }
})

it('keeps first-time Race beside Cup without duplicating track selection', () => {
  const screen = createHomeScreen({ ...state, raceAgainTrackName: undefined }, homeActions)
  expect([...screen.querySelectorAll('.home-primary-dock > button')].map(action => action.getAttribute('data-action'))).toEqual(['race', 'arcade-cup'])
  expect(screen.querySelectorAll('[data-action="race"]')).toHaveLength(1)
  expect(screen.querySelector('.home-play-modes')).toBeNull()
})
