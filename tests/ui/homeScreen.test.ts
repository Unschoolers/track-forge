// @vitest-environment jsdom

import { createAppSnapshot } from '../fixtures/visualAppSnapshot'
import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it, vi } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
import { bindHomeCupClock } from '@/ui/screens/homePlay'
import { createHomeScreen, updateFriendsShortcut } from '@/ui/screens/homeScreen'
import { menuRacer, racerArtwork } from '@/presentation/racerArtwork'
import { createCup } from '@/application/race/circuitCup'
import { weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { applySessionTitleArtwork } from '@/ui/components/titlePresentation'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { winterCardArtwork } from '@/presentation/winterArtwork'

const track = createStarterTrack(asTrackId('starter'), 1)
const state = createAppSnapshot(track, { raceAgainTrackName: 'City Sprint' })

describe('home screen', () => {
  it.each([true, false])('uses the shared track picker for Solo with author access %s', admin => {
    const race = vi.fn()
    const actions = { race, raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }
    const home = createHomeScreen({ ...state, ...(admin ? { playgroundAuthor: true } : {}), driftAvailable: true }, actions)
    expect(home.querySelector('[data-action="home-drift"]')).toBeNull()
    expect(home.querySelector('[data-action="race-again"]')).not.toBeNull()
    requireFixture(home.querySelector<HTMLButtonElement>('[data-action="tracks"]')).click()
    requireFixture(home.querySelector<HTMLButtonElement>('[data-action="my-tracks"]')).click()
    expect(race).toHaveBeenCalledOnce()
  })

  it('shows Friends beside Inbox and links directly to pending requests', () => {
    const friends = vi.fn<(requests?: true) => void>()
    const inbox = vi.fn()
    const home = createHomeScreen(state, {
      race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(),
      friends, inbox, pendingFriends: 2, unreadInbox: 3,
    })
    const shortcut = requireFixture(home.querySelector<HTMLElement>('[data-friends-shortcut]'))
    const control = requireFixture(shortcut.querySelector<HTMLButtonElement>('[data-action="friends"]'))
    const badge = requireFixture(shortcut.querySelector<HTMLElement>('.friends-request-badge'))
    const inboxControl = requireFixture(home.querySelector<HTMLButtonElement>('[data-action="inbox"]'))
    expect(control.getAttribute('aria-label')).toBe('Friends · 2 requests')
    expect(badge.textContent).toBe('2')
    expect(badge.hidden).toBe(false)
    expect(inboxControl.getAttribute('aria-label')).toBe('Inbox · 3 unread')
    control.click()
    expect(friends).toHaveBeenCalledExactlyOnceWith(true)
    expect(inbox).not.toHaveBeenCalled()

    updateFriendsShortcut(shortcut, 8)
    expect(control.getAttribute('aria-label')).toBe('Friends · 8+ requests')
    expect(badge.textContent).toBe('8+')
    updateFriendsShortcut(shortcut, 0)
    expect(control.getAttribute('aria-label')).toBe('Friends')
    expect(badge.hidden).toBe(true)
    expect(inboxControl.getAttribute('aria-label')).toBe('Inbox · 3 unread')
    control.click()
    expect(friends).toHaveBeenCalledTimes(2)
    expect(friends.mock.calls[1]?.[0]).toBeUndefined()
    inboxControl.click()
    expect(inbox).toHaveBeenCalledOnce()
  })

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

  it('switches the visible primary action without opening a race or changing the artwork', () => {
    const lobby = {}
    const callbacks = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), nearby: vi.fn(), cup: vi.fn(), options: vi.fn(), lobby }
    const home = createHomeScreen(state, callbacks)
    const click = (name: string) => requireFixture(home.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)).click()
    const active = () => home.querySelector('.home-mode-panel:not([hidden]) .tf-menu-action--primary')?.getAttribute('data-action')
    const background = home.querySelector('.home-artwork')
    expect(active()).toBe('race-again')
    expect(home.querySelector('.home-track-name')?.textContent).toBe('City Sprint')
    expect(home.querySelector('[data-action="race-again"]')?.getAttribute('aria-label')).toBe('Race again · City Sprint')
    expect(home.querySelector('[data-action="race"]')).toBeNull()
    expect(home.querySelectorAll('[data-action="race-again"] svg')).toHaveLength(1)
    expect(home.querySelector('[data-action="race-again"] .home-track-name')?.textContent).toBe('City Sprint')
    expect(home.querySelector('[data-action="home-mode-cup"] svg')).not.toBeNull()
    expect(home.querySelectorAll('.home-modes [aria-pressed="true"]')).toHaveLength(1)
    click('home-mode-cup')
    expect(active()).toBe('arcade-cup')
    expect(callbacks.cup).not.toHaveBeenCalled()
    click('arcade-cup')
    click('home-mode-multiplayer')
    expect(active()).toBe('nearby')
    expect(callbacks.nearby).not.toHaveBeenCalled()
    click('nearby')
    expect(createHomeScreen(state, callbacks).querySelector('[data-action="home-mode-multiplayer"]')?.getAttribute('aria-pressed')).toBe('true')
    click('home-mode-solo')
    expect(active()).toBe('race-again')
    expect(callbacks.raceAgain).not.toHaveBeenCalled()
    click('tracks')
    click('my-tracks')
    click('home-back')
    click('race-again')
    for (const action of [callbacks.race, callbacks.raceAgain, callbacks.cup, callbacks.nearby]) expect(action).toHaveBeenCalledOnce()
    expect(home.querySelector('.home-artwork')).toBe(background)
  })

  it('opens the Shop from the main menu in one tap', () => {
    const shop = vi.fn()
    const screen = createHomeScreen(state, { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), garage: vi.fn(), shop })
    const action = requireFixture(screen.querySelector<HTMLButtonElement>('nav [data-action="shop"]'))
    expect(action.textContent).toBe('Shop')
    action.click()
    expect(shop).toHaveBeenCalledOnce()
  })

  it('keeps Garage direct, groups Tracks, and restores play mode and focus on Escape', () => {
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), discover: vi.fn(), cup: vi.fn(),
      options: vi.fn(), updates: vi.fn(), garage: vi.fn(), profile: vi.fn() }
    const screen = createHomeScreen(state, actions)
    document.body.append(screen)
    const find = (id: string) => requireFixture(screen.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
    try {
      const navigation = requireFixture(screen.querySelector('nav[aria-label="Main menu"]'))
      expect(navigation.getAttribute('data-ui-surface')).toBe('glass')
      expect(Array.from(navigation.querySelectorAll('button'), button => button.textContent)).toEqual(['Tracks', 'Garage'])
      const play = requireFixture(screen.querySelector<HTMLElement>('section[aria-label="Play"]'))
      expect(play.dataset.uiSurface).toBe('dense')
      expect(play.querySelector('.home-modes')?.getAttribute('data-ui-surface')).toBe('glass')
      expect(find('editor').closest('[hidden]')).not.toBeNull()
      find('home-mode-cup').click()
      find('tracks').click()
      expect(play.hidden).toBe(true)
      expect(find('tracks').getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(find('my-tracks'))
      for (const [action, callback] of Object.entries({ 'my-tracks': actions.race, editor: actions.edit, discover: actions.discover })) {
        expect(find(action).closest('[hidden]')).toBeNull()
        find(action).click()
        expect(callback).toHaveBeenCalledOnce()
      }
      find('editor').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(document.activeElement).toBe(find('tracks'))
      expect(play.hidden).toBe(false)
      expect(find('home-mode-cup').getAttribute('aria-pressed')).toBe('true')
      for (const [action, callback] of Object.entries({ garage: actions.garage, profile: actions.profile, options: actions.options, 'open-updates': actions.updates })) {
        find(action).click()
        expect(callback).toHaveBeenCalledOnce()
      }
    } finally { screen.remove() }
  })

  it('shows a single track label tied to the rematch even with another track selected', () => {
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }
    const screen = createHomeScreen({ ...state, cupProgress: { checkpoint: createCup(), bestPlacement: 1 } }, actions)
    expect(screen.querySelectorAll('.home-track-name')).toHaveLength(1)
    expect(screen.querySelector('.home-track-name')?.textContent).toBe(state.raceAgainTrackName)
    expect(screen.querySelector('[aria-label="Current track"]')).toBeNull()
    const empty = createHomeScreen({ ...state, raceAgainTrackName: undefined, currentTrack: null }, actions)
    expect(empty.querySelector('.home-mode-detail')?.textContent).toBe('Choose a track to race')
  })

  it('names unfinished Cups and keeps racing primary; completed Cups do not offer Resume', () => {
    const resumeCup = vi.fn()
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), resumeCup }
    const checkpoint = createCup()
    const render = (cup: typeof checkpoint) => createHomeScreen({ ...state, cupProgress: { checkpoint: cup, bestPlacement: null } }, actions)
    const screen = render(checkpoint)
    expect(screen.querySelector('[data-action="resume-cup"]')?.getAttribute('aria-label')).toBe('Resume Classic Cup · 0/4 races complete')
    expect(screen.querySelector('.home-mode-panel:not([hidden]) .tf-menu-action--primary')?.getAttribute('data-action')).toBe('race-again')
    requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-mode-cup"]')).click()
    expect(screen.querySelector('.home-mode-panel:not([hidden]) .tf-menu-action--primary')?.getAttribute('data-action')).toBe('resume-cup')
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

  it('exposes an eligible pass and its progress directly under the brand without a second view', () => {
    const forgePass = vi.fn()
    const actions = { options: vi.fn(), race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn() }
    const screen = createHomeScreen(state, { ...actions, forgePass })
    expect(screen.querySelector('h1[aria-label="Wheeligans"]')).toBeNull()
    const pass = requireFixture(screen.querySelector<HTMLButtonElement>('.tf-menu-content [data-action="open-forge-pass"]'))
    expect(pass.closest('[hidden]')).toBeNull()
    expect(pass.textContent).toContain('Season Pass')
    expect(pass.textContent).toContain('0/20')
    pass.click()
    expect(forgePass).toHaveBeenCalledOnce()
    expect(createHomeScreen(state, actions).querySelector('.pass-shortcut')).toBeNull()
  })

  it('shows the preferred season’s artwork and levels with outstanding spins from every pass', () => {
    const now = winterSeason.endsAt
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
    try {
      const season = { ...winterSeason, id: '12345678-1234-4234-8234-123456789abc', title: 'Summer Circuit',
        startsAt: now, endsAt: now + 86_400_000, theme: 'red' as const }
      const quests = {
        ledger: newQuestLedger(now), error: null, currentSeason: season,
        seasonPasses: [{ season, progress: { seasonId: season.id, days: [1], spins: [] } }],
        forgePass: { seasonId: winterSeason.id, days: [1], spins: [] },
      }
      const readPoster = vi.fn(async () => null)
      const screen = createHomeScreen({ ...state, quests }, {
        options: vi.fn(), race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), forgePass: vi.fn(), readPoster,
      })
      const pass = requireFixture(screen.querySelector('.pass-shortcut'))
      expect(readPoster).toHaveBeenCalledExactlyOnceWith(season.id)
      expect(pass.querySelector('img')?.dataset.theme).toBe('red')
      expect(pass.textContent).toContain(season.title)
      expect(pass.querySelector('progress')?.value).toBe(1)
      expect(pass.querySelector('progress')?.max).toBe(season.levels)
      expect(pass.querySelector('.career-ready-badge')?.textContent).toBe('2 spins')
      expect(pass.getAttribute('aria-label')).toContain('Summer Circuit, 1/20 levels, 2 spins available')
    } finally { clock.mockRestore() }
  })

  it('shows Quests directly in the dock and marks unredeemed daily or weekly rewards', () => {
    const quests = vi.fn()
    const actions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn(), quests }
    const now = Date.UTC(2026, 10, 23)
    let ledger = newQuestLedger(now)
    const render = () => createHomeScreen({ ...state, quests: { ledger, error: null } }, actions)
    const empty = render()
    const trophy = empty.querySelector<HTMLButtonElement>('[data-action="quests"]')
    expect(trophy?.closest('[hidden]')).toBeNull()
    expect(trophy?.textContent).toBe('Quests')
    expect(trophy?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(empty.querySelector('nav [data-action="quests"]')).toBe(trophy)
    expect(empty.querySelector('[data-action="quests"]')?.classList.contains('home-rewards-ready')).toBe(false)
    trophy?.click()
    expect(quests).toHaveBeenCalledOnce()

    for (const trackId of ['one', 'two', 'three']) {
      ledger = advanceQuests(ledger, now, { kind: 'build', trackId })
    }
    const ready = render()
    expect(ready.querySelector('[data-action="quests"]')?.classList.contains('home-rewards-ready')).toBe(true)
    expect(ready.querySelector('[data-action="quests"]')?.getAttribute('aria-label')).toBe('Quests · 2 rewards ready to redeem')
    ledger = claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' }, () => 0)
    const weekly = render()
    expect(weekly.querySelector('[data-action="quests"]')?.classList.contains('home-rewards-ready')).toBe(true)
    expect(weekly.querySelector('[data-action="quests"]')?.getAttribute('aria-label')).toBe('Quests · 1 reward ready to redeem')
    ledger = claimQuestReward(ledger, now, { period: 'weekly', periodId: ledger.weekly.id, reward: 'build' }, () => 0)
    const redeemed = render()
    expect(redeemed.querySelector('[data-action="quests"]')?.classList.contains('home-rewards-ready')).toBe(false)
    expect(redeemed.querySelector('[data-action="quests"]')?.textContent).toBe('Quests')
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

it('features the owned Legendary Yellow season cutout on Home and clears only its display', () => {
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
    const cup = screen.querySelector<HTMLElement>('.home-cup')
    expect(cup?.dataset.featuredCar).toBe(car)
    expect(cup?.querySelector('.home-track-name')?.textContent).toBe('Special championship')
  } finally { vi.useRealTimers() }
})

it('uses confirmed cloud paint rotation without pretending to know the event title', () => {
  const now = Date.UTC(2026, 11, 14, 12)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(now)
    const quests = { ledger: newQuestLedger(now), error: null, source: 'cloud' as const, featuredPaintCar: 'green' as const }
    const screen = createHomeScreen({ ...state, quests }, homeActions)
    const cup = screen.querySelector<HTMLElement>('.home-cup')
    expect(cup?.dataset.featuredCar).toBe('green')
    expect(cup?.querySelector('.home-track-name')?.textContent).toBe('Weekly prizes')
    const unknown = createHomeScreen({ ...state, quests: { ...quests, featuredPaintCar: null } }, homeActions)
    expect(unknown.querySelector('.home-cup-time')).toBeNull()
    expect(unknown.querySelector('.home-cup')?.hasAttribute('data-featured-car')).toBe(false)
  } finally { vi.useRealTimers() }
})

it('keeps first-time Race and a Cup mode without duplicating track selection', () => {
  const screen = createHomeScreen({ ...state, raceAgainTrackName: undefined }, homeActions)
  expect([...screen.querySelectorAll<HTMLButtonElement>('.home-modes > button')].map(action => action.dataset.action)).toEqual(['home-mode-solo', 'home-mode-cup'])
  expect(screen.querySelector('[data-action="arcade-cup"]')?.closest('[hidden]')).not.toBeNull()
  expect(screen.querySelectorAll('[data-action="race"]')).toHaveLength(1)
  expect(screen.querySelector('.home-track-selector')).toBeNull()
})

it('refreshes the Cup clock, removes expired time and cancels work on unmount', () => {
  vi.useFakeTimers()
  try {
    const now = Date.UTC(2026, 11, 14, 12)
    vi.setSystemTime(now)
    const week = weeklyCupId(now)
    const configuration = { schemaVersion: 1 as const, source: 'published' as const, revision: 'a'.repeat(64),
      snapshot: { ...weeklyCup(week), startsAt: now, endsAt: now + 90_000 }, displayTitle: 'Sprint' }
    const render = () => createHomeScreen({ ...state, weeklyCupMenu: { status: 'ready', week, configuration, courses: [] } }, homeActions)
    const screen = render()
    const stop = bindHomeCupClock(screen)
    expect(screen.querySelector('.home-cup-time')?.textContent).toBe('1m left')
    vi.advanceTimersByTime(60_000)
    expect(screen.querySelector('.home-cup-time')?.textContent).toBe('<1m left')
    bindHomeCupClock(render())?.()
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(30_000)
    expect(screen.querySelector('.home-cup-time')).toBeNull()
    stop?.()
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

const backgroundAward = { id: 'theme:winter', seasonId: winterSeason.id, title: 'Winter Legends',
  artwork: 'winter' as const, acquiredAt: 1 }
const backgroundActions = { race: vi.fn(), raceAgain: vi.fn(), edit: vi.fn(), options: vi.fn() }

function chooseHomeBackground(root: HTMLElement, value: string): void {
  const picker = requireFixture(root.querySelector<HTMLSelectElement>('select[aria-label="Home background"]'))
  picker.value = value
  picker.dispatchEvent(new Event('change'))
}

it('offers owned backgrounds without a racer and restores the preview on cancel', () => {
  const selectBackground = vi.fn(async () => undefined)
  const quests = { ledger: newQuestLedger(0), error: null, backgroundAwards: [backgroundAward], selectedBackgroundId: null }
  const screen = createHomeScreen({ ...state, quests }, { ...backgroundActions, selectBackground })
  const art = requireFixture(screen.querySelector<HTMLElement>('.home-artwork'))
  expect(screen.querySelector('[data-action="place-racer"]')).toBeNull()
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-background"]')).click()
  chooseHomeBackground(screen, backgroundAward.id)
  expect(art.style.getPropertyValue('--session-artwork-image')).not.toBe('')
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-background-cancel"]')).click()
  expect(art.style.getPropertyValue('--session-artwork-image')).toBe('')
  expect(selectBackground).not.toHaveBeenCalled()
})

it('previews a background with racer placement and commits both on Done', async () => {
  const selectBackground = vi.fn(async () => undefined)
  const placeRacer = vi.fn(() => true)
  const quests = { ledger: newQuestLedger(0), error: null, backgroundAwards: [backgroundAward],
    ownedOutfits: ['blue:podium-racer'], equippedOutfits: { blue: 'blue:podium-racer' } }
  const screen = createHomeScreen({ ...state, quests }, { ...backgroundActions, selectBackground, placeRacer })
  expect(screen.querySelector('[data-action="home-background"]')).toBeNull()
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="place-racer"]')).click()
  chooseHomeBackground(screen, backgroundAward.id)
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="avatar-smaller"]')).click()
  expect(selectBackground).not.toHaveBeenCalled()
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="avatar-done"]')).click()
  await vi.waitFor(() => expect(selectBackground).toHaveBeenCalledWith(backgroundAward.id))
  await vi.waitFor(() => expect(placeRacer).toHaveBeenCalledWith(expect.objectContaining({ scale: expect.closeTo(.65) })))
  expect(screen.classList.contains('avatar-placement-active')).toBe(false)
})

it('keeps the placement draft open when background saving fails and allows cancellation', async () => {
  const selectBackground = vi.fn(async () => { throw new Error('Offline') })
  const placeRacer = vi.fn(() => true)
  const quests = { ledger: newQuestLedger(0), error: null, backgroundAwards: [backgroundAward],
    ownedOutfits: ['blue:podium-racer'], equippedOutfits: { blue: 'blue:podium-racer' } }
  const screen = createHomeScreen({ ...state, quests }, { ...backgroundActions, selectBackground, placeRacer })
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="place-racer"]')).click()
  chooseHomeBackground(screen, backgroundAward.id)
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="avatar-done"]')).click()
  await vi.waitFor(() => expect(screen.querySelector('[role="status"]')?.textContent).toContain('Offline'))
  expect(screen.classList.contains('avatar-placement-active')).toBe(true)
  expect(placeRacer).not.toHaveBeenCalled()
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="avatar-cancel"]')).click()
  expect(screen.querySelector<HTMLElement>('.home-artwork')?.style.getPropertyValue('--session-artwork-image')).toBe('')
})

it('restores the default background and hides controls without an available inventory', async () => {
  const selectBackground = vi.fn(async () => undefined)
  const quests = { ledger: newQuestLedger(0), error: null, backgroundAwards: [backgroundAward],
    selectedBackgroundId: backgroundAward.id }
  const screen = createHomeScreen({ ...state, quests }, { ...backgroundActions, selectBackground })
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-background"]')).click()
  chooseHomeBackground(screen, '')
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-background-apply"]')).click()
  await vi.waitFor(() => expect(selectBackground).toHaveBeenCalledWith(null))
  expect(createHomeScreen({ ...state, quests: { ...quests, readOnly: true } }, { ...backgroundActions, selectBackground })
    .querySelector('[data-action="home-background"]')).toBeNull()
  expect(createHomeScreen(state, { ...backgroundActions, selectBackground }).querySelector('[data-action="home-background"]')).toBeNull()
})

it('lists multiple backgrounds from the same season by collectible identity', () => {
  const second = { ...backgroundAward, id: 'theme:circuit', title: 'Circuit', artwork: 'circuit' as const }
  const selectBackground = vi.fn(async () => undefined)
  const quests = { ledger: newQuestLedger(0), error: null, backgroundAwards: [backgroundAward, second],
    selectedBackgroundId: backgroundAward.id }
  const screen = createHomeScreen({ ...state, quests, selectedSeasonBackground: backgroundAward }, { ...backgroundActions, selectBackground })
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-background"]')).click()
  chooseHomeBackground(screen, second.id)
  requireFixture(screen.querySelector<HTMLButtonElement>('[data-action="home-background-apply"]')).click()
  expect(selectBackground).toHaveBeenCalledWith(second.id)
})

it('renders the confirmed background while inventory is unavailable', () => {
  const screen = createHomeScreen({ ...state, selectedSeasonBackground: backgroundAward }, backgroundActions)
  expect(screen.querySelector<HTMLElement>('.home-artwork')?.style.getPropertyValue('--session-artwork-image')).not.toBe('')
  expect(screen.querySelector('[data-action="home-background"]')).toBeNull()
})
