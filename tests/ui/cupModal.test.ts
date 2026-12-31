// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { registerStudioSkin, studioSkinId } from '@/domain/progression/vehicleSkins'
import * as skinLoader from '@/presentation/loadStudioSkin'
import type { AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { createCup, createWeeklyCup, recordCupResult, advanceCup } from '@/application/race/circuitCup'
import { createCupPracticePicker } from '@/ui/modals/cupPracticeModal'
import { createCupModal, nextCupPresentationBoundary } from '@/ui/modals/cupModal'
import { racerArtwork } from '@/presentation/racerArtwork'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { weeklyCup, PODIUM_CUP_START, PODIUM_SETTLEMENT_GRACE_MS } from '@/domain/race/cupLeaderboard'
import { TUNED_CUP_SCORING, VERIFIED_CUP_SCORING } from '@/domain/race/weeklyCupConfiguration'
import { newQuestLedger } from '@/domain/progression/quests'

const officialTrack = OFFICIAL_CIRCUITS[0]?.track
if (!officialTrack) throw new Error('Missing official circuit for Cup UI test')
const track = officialTrack

function state(lineup: readonly string[]): AppSnapshot {
  return {
    mode: 'home', paused: false, overlay: { type: 'cup' },
    tracks: [], currentTrack: track,
    editor: createEditorState(track.points, track.trees, track.start, track.terrain, track),
    editorUi: {
      tool: 'draw', surface: 'street', structure: 'surface',
      terrainBrush: { mode: 'ground', radius: 96 },
      grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
    },
    preferences: {
      car: 'blue', difficulty: 'normal', audioEnabled: true,
      hapticsEnabled: true, dynamicZoomEnabled: true,
    },
    cupProgress: { checkpoint: null, bestPlacement: null, lineup },
    scoresByTrack: {}, notice: null,
  }
}

function actions() {
  return {
    close: vi.fn(), navigate: vi.fn(), difficulty: vi.fn(), addTrack: vi.fn(), loadCurated: vi.fn(), loadClassic: vi.fn(),
    removeTrack: vi.fn(), moveTrack: vi.fn(), start: vi.fn(), resume: vi.fn(), hostNearby: vi.fn(), startWeekly: vi.fn(),
  }
}

describe('Championship menu', () => {
  it('shows a compact hub and does not expose editing or leaderboard controls until selected', () => {
    const callbacks = actions()
    const overlay = createCupModal(state([track.id]), callbacks)
    expect(overlay.querySelector('[data-action="cup-add-track"]')).toBeNull()
    expect(overlay.querySelector('[data-action="start-cup"]')).toBeNull()
    for (const view of ['classic', 'curated', 'custom', 'leaderboard', 'nearby']) {
      overlay.querySelector<HTMLButtonElement>(`[data-action="cup-select-${view}"]`)?.click()
      expect(callbacks.navigate).toHaveBeenLastCalledWith(view)
    }
  })

  it('keeps initial weekly loading outside the hub and detail layout while retaining navigation', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 14))
      const week = Date.now() / 86400000
      const initial: AppSnapshot = { ...state([]), weeklyCupMenu: { status: 'loading', week } }
      const callbacks = actions()
      const hub = createCupModal(initial, callbacks)
      expect(hub.querySelector(':scope > [role="status"] .visually-hidden')?.textContent).toBe('Loading Weekly Cup…')
      expect(hub.querySelector('.modal-body')?.textContent).not.toContain('Loading Weekly Cup…')
      expect(hub.querySelector('[data-action="cup-select-weekly"]')).toBeNull()
      hub.querySelector<HTMLButtonElement>('[data-action="cup-select-classic"]')?.click()
      expect(callbacks.navigate).toHaveBeenCalledWith('classic')
      const weekly = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, callbacks)
      expect(weekly.querySelector(':scope > [role="status"] .visually-hidden')?.textContent).toBe('Loading official Cup courses…')
      expect(weekly.querySelector('.modal-body')?.textContent).not.toContain('Loading official Cup courses…')
      expect(weekly.querySelector<HTMLButtonElement>('.modal-footer .button-primary')?.disabled).toBe(true)
    } finally { vi.useRealTimers() }
  })

  it('fits each route in a menu icon and keeps the full previews in the lineup', () => {
    const geometry = new TrackGeometryService()
    const hub = createCupModal(state([]), actions(), geometry)
    const routes = ['classic', 'curated'].map(view => {
      const art = hub.querySelector(`[data-action="cup-select-${view}"] .cup-destination-art`)
      expect(art?.querySelector('.track-preview')).toBeNull()
      const line = art?.querySelector('svg.cup-icon path')
      expect(line?.getAttribute('stroke')).toBe('currentColor')
      return line?.getAttribute('d')
    })
    expect(routes[0]).not.toBe(routes[1])
    const detail = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'classic' } }, actions(), geometry)
    expect(detail.querySelectorAll('.cup-track-row .track-preview')).toHaveLength(4)
  })

  it.each(['classic', 'curated'] as const)('starts %s as a time trial without an AI selector', view => {
    const callbacks = actions()
    const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view } }, callbacks)
    expect(overlay.querySelector('[aria-label="Cup race difficulty"]')).toBeNull()
    expect(overlay.textContent).toContain('Fastest combined time wins')
    expect(overlay.textContent).toContain('world leader’s ghost')
    expect(overlay.textContent).toContain('personal best')
    overlay.querySelector<HTMLButtonElement>('[data-action="start-cup"]')?.click()
    expect(callbacks.start).toHaveBeenCalledOnce()
  })

  it('shows ordered custom tracks and dispatches deliberate editing, difficulty and start actions', () => {
    const callbacks = actions()
    const second = OFFICIAL_CIRCUITS[1]?.track
    if (!second) throw new Error('Missing second circuit')
    const overlay = createCupModal({ ...state([track.id, second.id]), overlay: { type: 'cup', view: 'custom' } }, callbacks)
    const lineup = overlay.querySelector('ol.cup-track-list')
    expect(lineup?.getAttribute('aria-label')).toBe('Cup track order')
    expect(lineup?.querySelectorAll('li')).toHaveLength(2)
    expect([...overlay.querySelectorAll('.cup-track-name')].map(node => node.textContent)).toEqual([`1. ${track.name}`, `2. ${second.name}`])
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-down-0"]')?.click()
    expect(callbacks.moveTrack).toHaveBeenCalledExactlyOnceWith(0, 1)
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-remove-1"]')?.click()
    expect(callbacks.removeTrack).toHaveBeenCalledExactlyOnceWith(1)
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-add-track"]')?.click()
    expect(callbacks.addTrack).toHaveBeenCalledOnce()
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-difficulty-hard"]')?.click()
    expect(callbacks.difficulty).toHaveBeenCalledExactlyOnceWith('hard')
    overlay.querySelector<HTMLButtonElement>('[data-action="start-cup"]')?.click()
    expect(callbacks.start).toHaveBeenCalledOnce()
  })

  it('shows the saved championship rather than the editable lineup and gives Resume priority', () => {
    const callbacks = actions()
    const initial = state([track.id])
    const overlay = createCupModal({ ...initial,
      cupProgress: { checkpoint: createCup(), bestPlacement: null, lineup: [track.id] },
    }, callbacks)
    expect(overlay.querySelector('.cup-progress-card')?.textContent).toContain('Classic Cup')
    expect(overlay.querySelector('.cup-progress-card')?.textContent).toContain('Race 1 of 4')
    const primary = overlay.querySelectorAll<HTMLButtonElement>('.button-primary')
    expect(primary).toHaveLength(1)
    expect(primary[0]?.dataset.action).toBe('resume-cup')
    primary[0]?.click()
    expect(callbacks.resume).toHaveBeenCalledOnce()
    expect(callbacks.start).not.toHaveBeenCalled()
  })

  it('keeps nearby hosting separate from a saved solo Cup and offers preset loading', () => {
    const callbacks = actions()
    const overlay = createCupModal({ ...state([track.id]), overlay: { type: 'cup', returnTo: 'nearby' },
      cupProgress: { checkpoint: createCup(), bestPlacement: null, lineup: [track.id] },
    }, callbacks)
    expect(overlay.querySelector('[data-action="resume-cup"]')).toBeNull()
    expect(overlay.querySelector('[data-action="start-cup"]')).toBeNull()
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-load-curated"]')?.click()
    expect(callbacks.loadCurated).toHaveBeenCalledOnce()
    overlay.querySelector<HTMLButtonElement>('[data-action="host-nearby-cup"]')?.click()
    expect(callbacks.hostNearby).toHaveBeenCalledOnce()
  })

  it.each(['custom', 'nearby'] as const)('keeps empty %s lineups editable but cannot start', view => {
    const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view } }, actions())
    expect(overlay.querySelector<HTMLButtonElement>('.modal-footer .button-primary')?.disabled).toBe(true)
    expect(overlay.querySelector<HTMLButtonElement>('[data-action="cup-add-track"]')?.disabled).toBe(false)
  })

  it('shows a read-only curated preset independently from an empty custom lineup', () => {
    const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'curated' } }, actions())
    expect(overlay.querySelectorAll('.cup-track-list li')).toHaveLength(3)
    expect(overlay.querySelector('[data-action="cup-add-track"]')).toBeNull()
    expect(overlay.querySelector<HTMLButtonElement>('[data-action="start-cup"]')?.disabled).toBe(false)
  })
})

it('shows the Season 1 card artwork for the first Blue Cup', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    const now = Date.UTC(2026, 11, 1)
    vi.setSystemTime(now)
    const week = Date.UTC(2026, 10, 30) / 86400000
    let cup = createWeeklyCup('red', 'normal', week, '111')
    const standings = [{ id: 'player', car: 'red' as const, player: true, place: 1, finishTime: 10, lap: 1 }]
    for (let i = 0; i < 3; i++) cup = recordCupResult(i ? advanceCup(cup) : cup, standings, now)
    const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'weekly' }, cupProgress: { checkpoint: cup, bestPlacement: null } },
      actions(), undefined, { account: null, rememberedOwner: '111' })
    const reward = overlay.querySelector<HTMLElement>('.cup-weekly-reward')
    expect(reward?.dataset.featuredCar).toBe('blue')
    expect(reward?.hasAttribute('data-locked')).toBe(false)
    expect(reward?.querySelector(':scope > .racer-preview')?.getAttribute('alt')).toBe('Blue racer card')
    expect(reward?.textContent).toContain('Season 1 cards')
    expect(reward?.textContent).toContain('Publish a finish to earn a card.')
    expect(reward?.querySelectorAll('.cup-reward-tiers li')).toHaveLength(4)
    expect(reward?.querySelector('.cup-settlement-rules')?.hasAttribute('open')).toBe(false)
    expect(reward?.textContent).toContain('Top 3Legendary')
    expect(overlay.querySelectorAll('.cup-event-date')).toHaveLength(1)
    expect(reward?.querySelectorAll('.cup-tier-portrait')).toHaveLength(4)
    expect(reward?.dataset.uiSurface).toBe('artwork')
    expect(reward?.querySelectorAll('button')).toHaveLength(1)
    expect(reward?.querySelector('[data-action="cup-racer-cards"]')?.textContent).toBe('View racer cards')
    expect(reward?.querySelector('[data-action="cup-earned-racer-cards"]')).toBeNull()
    expect(overlay.querySelector('[aria-label="Cup race difficulty"]')).toBeNull()
    expect(overlay.textContent).toContain('Fastest combined time wins')
  } finally { vi.useRealTimers() }
})

describe('Championship event presentation', () => {
  it('promotes the weekly event above the mode grid and retains the existing navigation actions', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 1))
      const callbacks = actions()
      const overlay = createCupModal(state([track.id]), callbacks)
      const body = overlay.querySelector('.modal-body')
      const featured = body?.querySelector<HTMLButtonElement>('.cup-featured')
      const spotlight = body?.querySelector('.cup-hub-featured')
      expect(body?.firstElementChild).toBe(spotlight)
      expect(spotlight?.contains(featured ?? null)).toBe(true)
      expect(spotlight?.nextElementSibling?.classList.contains('cup-secondary-modes')).toBe(true)
      expect(featured?.dataset.featuredCar).toBe('blue')
      expect(featured?.textContent).toContain('Racer cards · Top 3 Legendary')
      expect(featured?.textContent).toContain('Blue only')
      expect(featured?.querySelector('.cup-featured-racer')?.getAttribute('alt')).toBe('Blue racer card')
      expect(body?.querySelectorAll('.cup-mode-grid .cup-destination')).toHaveLength(4)
      expect(overlay.querySelectorAll('[data-action="cup-select-leaderboard"]')).toHaveLength(1)
      featured?.click()
      expect(callbacks.navigate).toHaveBeenCalledExactlyOnceWith('weekly')
    } finally { vi.useRealTimers() }
  })

  it('places current leaders outside the entry action and ahead of secondary modes', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 15))
      const hub = createCupModal(state([]), actions())
      const spotlight = hub.querySelector('.cup-hub-featured')
      expect(spotlight?.querySelector('.cup-hero-podium-heading')?.textContent).toBe('Current leaders')
      expect(spotlight?.querySelector('[data-cup-hero-podium]')?.getAttribute('aria-live')).toBe('polite')
      expect(hub.querySelector('.cup-featured [data-cup-hero-podium]')).toBeNull()
      expect(spotlight?.nextElementSibling?.querySelector('.cup-mode-grid')).not.toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('opens standings from the podium header independently of the weekly entry action', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 15))
      const callbacks = actions()
      const hub = createCupModal(state([]), callbacks)
      const board = hub.querySelector<HTMLButtonElement>('.cup-leaders-header [data-action="cup-select-leaderboard"]')
      expect(board?.getAttribute('aria-label')).toBe('Leaderboards')
      expect(board?.querySelector('svg')).toBeTruthy()
      expect(hub.querySelector('.cup-utility-list')).toBeNull()
      board?.click()
      expect(callbacks.navigate).toHaveBeenCalledExactlyOnceWith('leaderboard')
    } finally { vi.useRealTimers() }
  })

  it('scrolls to more cups and focuses the first choice without entering it', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 15))
      const callbacks = actions()
      const hub = createCupModal(state([]), callbacks)
      document.body.append(hub)
      const modes = hub.querySelector<HTMLElement>('.cup-secondary-modes')
      if (!modes) throw new Error('Missing championship modes')
      modes.scrollIntoView = vi.fn()
      hub.querySelector<HTMLButtonElement>('[data-action="cup-show-modes"]')?.click()
      expect(modes.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
      expect(document.activeElement).toBe(modes.querySelector('[data-action="cup-select-classic"]'))
      expect(callbacks.navigate).not.toHaveBeenCalled()
      hub.remove()
    } finally { vi.useRealTimers() }
  })

  it('keeps unavailable modes out of the hub', () => {
    const { hostNearby: _hostNearby, startWeekly: _startWeekly, ...callbacks } = actions()
    const overlay = createCupModal(state([]), callbacks)
    expect(overlay.querySelector('.cup-featured')).toBeNull()
    expect(overlay.querySelector('[data-cup-hero-podium]')).toBeNull()
    expect(overlay.querySelector('[data-action="cup-show-modes"]')).toBeNull()
    expect(overlay.querySelector('.cup-utility-list [data-action="cup-select-leaderboard"]')).toBeTruthy()
    expect(overlay.querySelector('[data-action="cup-select-nearby"]')).toBeNull()
    expect(overlay.querySelectorAll('.cup-mode-grid .cup-destination')).toHaveLength(3)
  })

  it('withholds racer-card artwork and tiers before the Season 1 release week', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 10, 24))
      const callbacks = actions()
      const hub = createCupModal(state([]), callbacks)
      expect(hub.querySelector('.cup-featured-racer')).toBeNull()
      const event = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'weekly' } }, callbacks)
      expect(event.querySelector('.cup-racer-preview')).toBeNull()
      expect(event.querySelector('.cup-reward-tiers')).toBeNull()
      expect(event.textContent).toContain('No weekly event')
    } finally { vi.useRealTimers() }
  })

  it('requires the featured car with Garage tuning and preserves track order and fixes the global leader as opponent', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 1))
      const initial = state([])
      const callbacks = actions()
      const overlay = createCupModal({ ...initial, preferences: { ...initial.preferences, car: 'red' },
        overlay: { type: 'cup', view: 'weekly' } }, callbacks, undefined, { account: { userId: '123', progress: null } })
      expect(overlay.querySelector('.cup-reward-title')?.textContent).toBe('Blue World Cup racer')
      expect(overlay.querySelector('.cup-weekly-facts')?.textContent).toContain('Blue only')
      expect(overlay.querySelector('.cup-weekly-facts')?.textContent).toContain('Garage tuning allowed')
      expect(overlay.querySelector('.cup-weekly-facts')?.textContent).not.toContain('Stock Red')
      expect(overlay.querySelector<HTMLTimeElement>('.cup-event-date')?.dateTime).toBe('2026-12-07T00:00:00.000Z')
      expect(overlay.querySelector('.cup-event-date')?.textContent).toBe('Closes 7 Dec 2026, 00:00 UTC')
      checkPreparationLayout(overlay)
      expect([...overlay.querySelectorAll('.cup-weekly-lineup .cup-track-name')].map(node => node.textContent))
        .toEqual(['Harbor Grid', 'Canyon Run', 'Playroom Clover'])
      expect([...overlay.querySelectorAll('.cup-round-label')].map(node => node.textContent))
        .toEqual(['Round 1', 'Round 2', 'Round 3'])
      const lineup = overlay.querySelector('ol.cup-weekly-lineup')
      expect(lineup?.parentElement?.getAttribute('data-ui-surface')).toBe('glass')
      expect(lineup?.hasAttribute('data-ui-surface')).toBe(false)
      expect([...lineup?.children ?? []].map(child => child.tagName)).toEqual(['LI', 'LI', 'LI'])
      expect(overlay.querySelector('.cup-ghost-choice')?.getAttribute('data-ui-surface')).toBe('dense')
      expect(overlay.querySelector('.cup-ghost-choice input')).toBeNull()
      expect(overlay.querySelector('.cup-ghost-choice')?.textContent).toContain('Global leader ghost')
      const disconnected = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, callbacks)
      expect(disconnected.querySelector<HTMLButtonElement>('[data-action="prepare-weekly-cup"]')?.disabled).toBe(true)
      const start = overlay.querySelector<HTMLButtonElement>('[data-action="prepare-weekly-cup"]')
      expect(start?.disabled).toBe(false)
      start?.click()
      expect(callbacks.startWeekly).toHaveBeenLastCalledWith(Date.UTC(2026, 10, 30) / 86400000)
      overlay.querySelector<HTMLButtonElement>('.cup-prep-rules [data-action="cup-select-leaderboard"]')?.click()
      expect(callbacks.navigate).toHaveBeenLastCalledWith('leaderboard')
    } finally { vi.useRealTimers() }
  })

  it('routes the reward action to racer collection without revealing a card automatically', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(Date.UTC(2026, 11, 1))
      const racerCards = vi.fn()
      const account = { userId: '123', progress: {
        ledger: newQuestLedger(0), racerCards: [{ week: PODIUM_CUP_START, car: 'blue' as const, rank: 1, entrants: 30, revealed: false }],
        ownedOutfits: [], equippedOutfits: {}, revision: 1, legacyImported: false,
      } }
      const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'weekly' } },
        { ...actions(), racerCards }, undefined, { account })
      const rewardAction = overlay.querySelector<HTMLButtonElement>('[data-action="cup-earned-racer-cards"]')
      expect(rewardAction?.textContent).toBe('Reveal earned cards · 1')
      expect(overlay.querySelector('.cup-settlement-rules')?.hasAttribute('open')).toBe(false)
      expect(racerCards).not.toHaveBeenCalled()
      rewardAction?.click()
      expect(racerCards).toHaveBeenCalledOnce()
    } finally { vi.useRealTimers() }
  })
})


it('advertises the Vintage skin only during the special event', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 7))
    const initial = { ...state([]), overlay: { type: 'cup' as const, view: 'weekly' as const } }
    const special = createCupModal(initial, actions())
    const hub = createCupModal(state([]), actions())
    expect(special.textContent).toContain('Vintage Cup')
    expect([...special.querySelectorAll('.cup-track-name')].map(node => node.textContent)).toEqual(['Desert sand', 'Rally', 'Ghostly'])
    expect(special.querySelector('img[alt="Vintage 1920 vehicle skin"]')).not.toBeNull()
    expect(hub.querySelector('.cup-featured-racer')?.getAttribute('alt')).toBe('Yellow racer card')
    expect(hub.querySelector('.cup-featured-skin-preview')?.getAttribute('alt')).toBe('Vintage 1920 vehicle skin')
    expect(special.textContent).toContain('Top 3 final standings')
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const standard = createCupModal(initial, actions())
    expect(standard.querySelector('img[alt="Vintage 1920 vehicle skin"]')).toBeNull()
    expect(standard.textContent).toContain('Yellow only')
  } finally { vi.useRealTimers() }
})


describe('Weekly Cup settlement feedback', () => {
  const close = Date.UTC(2026, 11, 7)
  const ready = close + PODIUM_SETTLEMENT_GRACE_MS

  it('explains the grace period on the hub without duplicating it in the current event', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(close)
      const callbacks = { ...actions(), racerCards: vi.fn() }
      const account = { userId: '123', progress: null }
      const overlay = createCupModal(state([]), callbacks, undefined, { account })
      const notice = overlay.querySelector('.cup-settlement-notice')
      expect(notice?.textContent).toContain('Blue Cup ended')
      expect(notice?.textContent).toContain('Finalizing results')
      expect(notice?.textContent).toContain('Eligible published finishes')
      expect(notice?.querySelector('button')).toBeNull()
      expect(overlay.querySelector<HTMLButtonElement>('[data-action="cup-select-weekly"]')?.disabled).toBe(false)
      const detail = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'weekly' } }, callbacks, undefined, { account })
      expect(detail.querySelector('.cup-settlement-notice')).toBeNull()
      expect(detail.querySelector<HTMLButtonElement>('[data-action="prepare-weekly-cup"]')?.disabled).toBe(false)
      expect(detail.querySelector('[data-action="cup-racer-cards"]')).not.toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('offers the existing card reconciliation action after the exact grace boundary, without promising an award', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const callbacks = { ...actions(), racerCards: vi.fn() }
      vi.setSystemTime(ready - 1)
      expect(createCupModal(state([]), callbacks).querySelector('.cup-settlement-notice')?.textContent).toContain('Finalizing results')
      vi.setSystemTime(ready)
      const overlay = createCupModal(state([]), callbacks)
      const notice = overlay.querySelector('.cup-settlement-notice')
      expect(notice?.textContent).toContain('If you published an eligible finish')
      expect(notice?.textContent).not.toContain('Finalizing results')
      notice?.querySelector<HTMLButtonElement>('[data-action="cup-check-settlement"]')?.click()
      expect(callbacks.racerCards).toHaveBeenCalledOnce()
      vi.setSystemTime(close + 24 * 60 * 60_000)
      expect(createCupModal(state([]), callbacks).querySelector('.cup-settlement-notice')).toBeNull()
    } finally { vi.useRealTimers() }
  })

  it('schedules only rollover, grace completion and notice expiry', () => {
    expect(nextCupPresentationBoundary(close - 1)).toBe(close)
    expect(nextCupPresentationBoundary(close)).toBe(ready)
    expect(nextCupPresentationBoundary(ready - 1)).toBe(ready)
    expect(nextCupPresentationBoundary(ready)).toBe(close + 24 * 60 * 60_000)
    expect(nextCupPresentationBoundary(close + 24 * 60 * 60_000)).toBe(close + 7 * 24 * 60 * 60_000)
  })
})

it('renders the published car, event title and downloaded course rather than the bundled calendar', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const week = Date.now() / 86400000
    const remote = freezeCupCourse({ ...track, name: 'Remote Harbor' }, `official-event-${'a'.repeat(64)}`)
    const snapshot = { ...weeklyCup(week), car: 'green' as const, title: 'Green Harbor Cup',
      reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer',
      special: 'green-harbor', trackIds: [remote.id, ...weeklyCup(week).trackIds.slice(1)] }
    const initial: AppSnapshot = { ...state([]), weeklyCupMenu: { week, status: 'ready',
      configuration: { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64), snapshot }, courses: [remote] } }
    const loading: AppSnapshot = { ...initial, weeklyCupMenu: { week, status: 'ready',
      configuration: { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64), snapshot },
      courses: [], courseStatus: 'loading' } }
    const loadingHub = createCupModal(loading, actions())
    expect(loadingHub.querySelector('.cup-featured-title')?.textContent).toBe('Green Harbor Cup')
    const loadingWeekly = createCupModal({ ...loading, overlay: { type: 'cup', view: 'weekly' } }, actions())
    expect(loadingWeekly.querySelector(':scope > [role="status"] .visually-hidden')?.textContent).toBe('Loading official Cup courses…')
    expect(loadingWeekly.querySelector('.modal-body')?.textContent).not.toContain('Loading official Cup courses…')
    expect(loadingWeekly.querySelector('.cup-track-name')?.textContent).toBe('Loading course…')
    expect(loadingWeekly.querySelector<HTMLButtonElement>('[data-action="prepare-weekly-cup"]')?.disabled).toBe(true)
    const hub = createCupModal(initial, actions())
    expect(hub.querySelector('.cup-featured')?.getAttribute('data-featured-car')).toBe('green')
    expect(hub.querySelector('.cup-featured-title')?.textContent).toBe('Green Harbor Cup')
    expect(hub.querySelector('.cup-featured-racer')?.getAttribute('alt')).toBe('Green racer card')
    const weekly = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, actions())
    expect(weekly.querySelector(':scope > [role="status"]')).toBeNull()
    expect(weekly.querySelector('.cup-track-name')?.textContent).toBe('Remote Harbor')
    expect(weekly.querySelector('.cup-weekly-reward')?.getAttribute('data-featured-car')).toBe('green')
  } finally { vi.useRealTimers() }
})

it('does not misrepresent a failed authoritative lookup as a bundled event', () => {
  const week = Math.floor(Date.UTC(2026, 11, 14) / 86400000)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(week * 86400000)
    const initial: AppSnapshot = { ...state([]), weeklyCupMenu: { week, status: 'unavailable' } }
    const hub = createCupModal(initial, actions())
    expect(hub.querySelector('.cup-featured')).toBeNull()
    expect(hub.querySelector(':scope > [role="status"]')).toBeNull()
    expect(hub.querySelector('.modal-body')?.textContent).toContain('Weekly Cup unavailable')
    const callbacks = actions()
    const weekly = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, callbacks)
    expect(weekly.querySelector<HTMLButtonElement>('.modal-footer .button-primary')?.disabled).toBe(true)
    expect(weekly.querySelector(':scope > [role="status"]')).toBeNull()
    weekly.querySelector<HTMLButtonElement>('[data-action="retry-weekly-cup"]')?.click()
    expect(callbacks.navigate).toHaveBeenCalledWith('weekly')
  } finally { vi.useRealTimers() }
})

it('uses the effective early cutoff for the previous Cup settlement notice', () => {
  const week = PODIUM_CUP_START + 14
  const snapshot = weeklyCup(week + 7)
  const cutoff = snapshot.startsAt - 86400000
  const selection = { schemaVersion: 1 as const, source: 'published' as const, revision: 'a'.repeat(64), snapshot,
    effectiveWindow: { startsAt: cutoff, endsAt: snapshot.endsAt } }
  expect(nextCupPresentationBoundary(cutoff, selection)).toBe(cutoff + 300000)
  expect(nextCupPresentationBoundary(cutoff + 300000, selection)).toBe(cutoff + 86400000)
})

it('shows XP totals with the collectible portraits only for eligible weekly Cups', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 7))
    const initial: AppSnapshot = { ...state([]), overlay: { type: 'cup', view: 'weekly' } }
    const earlier = createCupModal(initial, actions())
    expect(earlier.querySelector('.cup-reward-tiers')?.textContent).not.toContain('XP')
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const current = createCupModal(initial, actions())
    const tiers = current.querySelector('.cup-reward-tiers')
    expect(tiers?.querySelectorAll('.cup-tier-portrait')).toHaveLength(4)
    expect([...tiers?.querySelectorAll('strong') ?? []].map(tier => tier.textContent)).toEqual([
      'Legendary · 1,000 XP', 'Super Rare · 750 XP', 'Rare · 500 XP', 'Common · 250 XP',
    ])
    expect(current.querySelector('.cup-settlement-rules')?.textContent).toContain('remaining bonus arrives after settlement')
  } finally { vi.useRealTimers() }
})

it('selects and certifies a saved Cup without entering an ID', async () => {
  const id = 'a'.repeat(64)
  const start = vi.fn()
  const picker = createCupPracticePicker(state([]), {
    close: vi.fn(), current: () => true, start,
    list: async () => ({ items: [{ id, title: 'Winter', date: '2027-01-04', car: 'blue', rounds: 3 }] }),
  })
  try {
    const find = (action: string) => picker.element.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
    expect(picker.element.querySelector('input')).toBeNull()
    expect(find('certify-cup-round')?.disabled).toBe(true)
    await vi.waitFor(() => expect(find(`cup-practice-draft-${id}`)).not.toBeNull())
    find(`cup-practice-draft-${id}`)?.click()
    expect(find(`cup-practice-draft-${id}`)?.getAttribute('aria-pressed')).toBe('true')
    expect(find('certify-cup-round')?.disabled).toBe(false)
    find('certify-cup-round')?.click()
    expect(start).toHaveBeenCalledExactlyOnceWith(id, true)
  } finally { picker.cleanup() }
})

it('shows a retry after an unavailable draft list and leaves actions disabled for an empty list', async () => {
  const list = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce({ items: [] })
  const picker = createCupPracticePicker(state([]), { close: vi.fn(), current: () => true, start: vi.fn(), list })
  try {
    await vi.waitFor(() => expect(picker.element.textContent).toContain('Unavailable'))
    const retry = picker.element.querySelector<HTMLButtonElement>('[data-action="retry-cup-drafts"]')
    expect(retry?.hidden).toBe(false)
    retry?.click()
    await vi.waitFor(() => expect(picker.element.textContent).toContain('No private drafts'))
    expect(picker.element.querySelector<HTMLButtonElement>('[data-action="start-cup-practice"]')?.disabled).toBe(true)
  } finally { picker.cleanup() }
})

it('keeps server-reported pending Cup rewards visible beyond the grace window without blocking entry', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 16))
    const callbacks = actions()
    const account = { userId: '123', progress: null }
    const integrity = {
      recovered: 0, failed: 0, sampled: 0, complete: true, pending: 0, pendingMore: false,
      audited: false, missingReceipts: null, missingOutfits: null, inventoryRevision: 4,
      currentQuestEntitlements: 0, completedSeasonal: 0, recent: [],
      cupFinalization: { weeks: [PODIUM_CUP_START], more: false },
    }
    const hub = createCupModal(state([]), callbacks, undefined, { account, integrity })
    expect(hub.querySelector('.cup-settlement-notice')?.textContent).toContain('Cup rewards pending')
    const enter = hub.querySelector<HTMLButtonElement>('[data-action="cup-select-weekly"]')
    expect(enter?.disabled).toBe(false)
    enter?.click()
    expect(callbacks.navigate).toHaveBeenCalledWith('weekly')
    const clear = createCupModal(state([]), callbacks, undefined, { account, integrity: { ...integrity, cupFinalization: { weeks: [], more: false } } })
    expect(clear.querySelector('.cup-settlement-notice')).toBeNull()
  } finally { vi.useRealTimers() }
})

it('refreshes the featured and weekly skin titles after loading a published Studio reward', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const skinId = studioSkinId('red:fury', 'e'.repeat(64))
  const load = vi.spyOn(skinLoader, 'loadStudioSkin').mockImplementation(async () => {
    await Promise.resolve()
    registerStudioSkin(skinId, 'Silver Edge')
  })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const week = Date.now() / 86400000
    const snapshot = { ...weeklyCup(week), car: 'red' as const, title: 'Red Fury' }
    const initial: AppSnapshot = { ...state([]), weeklyCupMenu: { week, status: 'ready', courses: [],
      configuration: { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64), snapshot, rewardOverride: { skinId, topRank: 2 } } } }
    const hub = createCupModal(initial, actions())
    const weekly = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, actions())
    expect(load).toHaveBeenCalledWith(skinId)
    await Promise.all(load.mock.results.map(result => result.value))
    expect(hub.querySelector('.cup-featured-prize')?.textContent).toBe('Racer cards · Exclusive Silver Edge · Top 2')
    expect(weekly.querySelector('.cup-reward-title')?.textContent).toBe('Silver Edge')
  } finally { load.mockRestore(); vi.useRealTimers() }
})

it('opens season standings from the Cup hub starting with Red Fury on December 21 UTC', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 21) - 1)
    const callbacks = actions()
    expect(createCupModal(state([]), callbacks).querySelector('[data-action="cup-select-championship"]')).toBeNull()
    vi.setSystemTime(Date.UTC(2026, 11, 21))
    const modal = createCupModal(state([]), callbacks)
    modal.querySelector<HTMLButtonElement>('[data-action="cup-select-championship"]')?.click()
    expect(callbacks.navigate).toHaveBeenCalledExactlyOnceWith('championship')
  } finally { vi.useRealTimers() }
})

function weeklySetupRule(scoring: string | undefined) {
  if (scoring === TUNED_CUP_SCORING) return 'Garage tuning locked per run'
  return scoring ? 'Stock performance' : 'Garage tuning allowed'
}

async function verifyCupPreparation({ overlay, initial, week, rounds, tuned }: {
  overlay: HTMLElement; initial: AppSnapshot; week: number; rounds: number; tuned: boolean
}, callbacks: Parameters<typeof createCupModal>[1]) {
  const review = { week, revision: 'a'.repeat(64), attemptId: null, rival: { kind: 'personal' } as const, rivalName: 'Personal best' }
  expect(overlay.querySelector('[data-action="prepare-weekly-cup"]')?.textContent).toBe('Prepare')
  overlay.querySelector<HTMLButtonElement>('[data-action="change-cup-rival"]')?.click()
  overlay.querySelector<HTMLButtonElement>('[data-action="cup-rival-personal"]')?.click()
  overlay.querySelector<HTMLButtonElement>('[data-action="prepare-weekly-cup"]')?.click()
  expect(callbacks.reviewWeekly).toHaveBeenCalledExactlyOnceWith(review)
  expect(callbacks.startWeekly).not.toHaveBeenCalled()
  const prepared = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly',
    preparation: { ...review, owner: '123', epoch: undefined } } }, callbacks, undefined, { account: { userId: '123', progress: null } })
  await vi.waitFor(() => expect(prepared.querySelector('[data-action="start-verified-cup"]')?.textContent).toBe('Start Cup'))
  expect(prepared.querySelectorAll('.cup-track-row')).toHaveLength(rounds)
  expect(prepared.querySelector('.cup-train-round')).toBeNull()
  expect(prepared.querySelector('.cup-rival-current')?.textContent).toBe('Personal best')
  expect(prepared.querySelector('.cup-review-setup')?.textContent).toContain(tuned ? 'Locks at start' : 'Stock performance')
  prepared.querySelector<HTMLButtonElement>('[data-action="start-verified-cup"]')?.click()
  expect(callbacks.startWeekly).toHaveBeenCalledExactlyOnceWith(week, review.rival)
}

it.each([VERIFIED_CUP_SCORING, TUNED_CUP_SCORING, undefined])('offers the compact rival picker only on the active verified Cup (scoring=%s)', async scoring => {
  const verified = scoring !== undefined
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 14, 12))
    const week = Math.floor(Date.now() / 86400000)
    const snapshot = { ...weeklyCup(week), ...(scoring ? { scoring } : {}) }
    const initial: AppSnapshot = { ...state([]), overlay: { type: 'cup', view: 'weekly' },
      weeklyCupMenu: { week, status: 'ready', courses: [], configuration: {
        schemaVersion: 1, source: 'published', revision: 'a'.repeat(64), snapshot,
      } } }
    const callbacks = { ...actions(), reviewWeekly: vi.fn(), readVerified: vi.fn(async () => null), garage: vi.fn(), showGhost: vi.fn() }
    const overlay = createCupModal(initial, callbacks, undefined, { account: { userId: '123', progress: null } })
    await vi.waitFor(() => expect(overlay.querySelector('[data-action="prepare-weekly-cup"]')).not.toBeNull())
    expect(Boolean(overlay.querySelector('[data-action="change-cup-rival"]'))).toBe(verified)
    expect(overlay.querySelector('.cup-rival-current')?.textContent).toBe(verified ? 'World leader' : undefined)
    expect(callbacks.readVerified).toHaveBeenCalledTimes(verified ? 1 : 0)
    overlay.querySelector<HTMLButtonElement>('[data-action="setup-garage"]')?.click()
    expect(callbacks.garage).toHaveBeenCalledOnce()
    overlay.querySelector<HTMLButtonElement>('[data-action="toggle-show-ghost"]')?.click()
    expect(callbacks.showGhost).toHaveBeenCalledExactlyOnceWith(false)
    expect(callbacks.startWeekly).not.toHaveBeenCalled()
    const facts = overlay.querySelector('.cup-weekly-facts')?.textContent
    expect(facts).toContain(weeklySetupRule(scoring))
    expect(overlay.querySelector('.cup-race-caption')?.textContent).toBe(verified ? '10 of 10 runs remaining' : undefined)
    if (verified) {
      expect(facts).toContain('5 retries per run')
      await verifyCupPreparation({ overlay, initial, week, rounds: snapshot.trackIds.length, tuned: scoring === TUNED_CUP_SCORING }, callbacks)
    }
  } finally { vi.useRealTimers() }
})

it('shows the published racer and its rarity artwork independently of the extra vehicle skin', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const skinId = studioSkinId('red:firecrow', 'e'.repeat(64))
  registerStudioSkin(skinId, 'FireCrow')
  const load = vi.spyOn(skinLoader, 'loadStudioSkin').mockResolvedValue()
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 21))
    const week = Date.now() / 86400000
    const racerReward = {
      id: 'precision-driver', revision: 'a'.repeat(64), label: 'Precision Driver',
      avatar: { id: 'precision-avatar', revision: 'c'.repeat(64) },
      avatarVariants: { Legendary: { id: 'precision-legendary-avatar', revision: 'd'.repeat(64) } },
    }
    const initial: AppSnapshot = { ...state([]), weeklyCupMenu: { week, status: 'ready', courses: [],
      configuration: { schemaVersion: 1, source: 'published', revision: 'b'.repeat(64),
        snapshot: { ...weeklyCup(week), car: 'red', reward: 'red:world-cup-racer', podiumReward: 'red:podium-racer' },
        racerReward, rewardOverride: { skinId, topRank: 3 } } } }
    const hub = createCupModal(initial, actions())
    const card = hub.querySelector<HTMLImageElement>('.cup-featured-racer')
    expect(card?.alt).toBe('Precision Driver racer card')
    expect(card?.src).toContain(`/cup-racer-art/${week}/precision-driver/${racerReward.revision}/common`)
    expect(hub.querySelector('.cup-featured-skin-preview')).not.toBeNull()
    const detail = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, actions())
    expect(detail.querySelector('.cup-collectible-reward .cup-reward-title')?.textContent).toBe('Precision Driver')
    expect(detail.querySelector<HTMLImageElement>('.cup-collectible-reward .cup-racer-preview')?.src)
      .toContain(`/cup-racer-art/${week}/precision-driver/${racerReward.revision}/legendary`)
    const callbacks = { ...actions(), racerCards: vi.fn() }
    const preview = createCupModal({ ...initial, overlay: { type: 'cup', view: 'weekly' } }, callbacks)
    const open = preview.querySelector<HTMLButtonElement>('[data-action="cup-racer-cards"]')
    expect(open?.textContent).toBe('View racer cards')
    open?.click()
    const cards = [...preview.querySelectorAll<HTMLElement>('.cup-racer-preview-card')]
    expect(cards.map(card => card.dataset.rarity)).toEqual(['Common', 'Rare', 'Super Rare', 'Legendary'])
    for (const card of cards) {
      const slot = card.dataset.rarity?.toLowerCase().replace(' ', '-')
      expect(card.querySelector('img')?.getAttribute('src')).toContain(`/cup-racer-art/${week}/precision-driver/${racerReward.revision}/${slot}`)
    }
    expect(callbacks.racerCards).not.toHaveBeenCalled()
    preview.querySelector<HTMLElement>('.modal-back')?.click()
    expect(preview.querySelector('.cup-reward-tiers')).not.toBeNull()
    expect(preview.querySelector('.cup-racer-preview-gallery')).toBeNull()
    for (const tier of detail.querySelectorAll<HTMLElement>('.cup-reward-tiers li')) {
      const slot = tier.dataset.rarity === 'Legendary' ? 'avatar-legendary' : 'avatar'
      expect(tier.querySelector<HTMLImageElement>('.cup-tier-portrait')?.src)
        .toContain(`/cup-racer-art/${week}/precision-driver/${racerReward.revision}/${slot}`)
    }
    card?.dispatchEvent(new Event('error'))
    expect(card?.hidden).toBe(true)
    expect(hub.querySelector('.cup-racer-art-unavailable')?.textContent).toBe('Artwork unavailable')
  } finally { load.mockRestore(); vi.useRealTimers() }
})

it('previews the featured car’s four card tiers without an account or collection', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 21))
    const callbacks = actions()
    const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'weekly' } }, callbacks)
    const week = Date.now() / 86400000
    const car = weeklyCup(week).car
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-racer-cards"]')?.click()
    const cards = [...overlay.querySelectorAll<HTMLElement>('.cup-racer-preview-card')]
    expect(cards.map(card => card.dataset.rarity)).toEqual(['Common', 'Rare', 'Super Rare', 'Legendary'])
    expect(cards.map(card => card.querySelector('img')?.getAttribute('src'))).toEqual([
      racerArtwork(car, 'Common'), racerArtwork(car, 'Rare'), racerArtwork(car, 'Super Rare'), racerArtwork(car, 'Legendary'),
    ])
    overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(overlay.querySelector('.cup-reward-tiers')).not.toBeNull()
    expect(callbacks.close).not.toHaveBeenCalled()
    overlay.querySelector<HTMLButtonElement>('.modal-back')?.click()
    expect(callbacks.close).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})

it('trains an exact ready Weekly Cup round independently of eligibility or attempts', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const week = Date.now() / 86400000
    const remote = freezeCupCourse({ ...track, name: 'Training harbor' }, `official-event-${'a'.repeat(64)}`)
    const revision = 'b'.repeat(64)
    const snapshot = { ...weeklyCup(week), trackIds: [track.id, remote.id], scoring: VERIFIED_CUP_SCORING }
    const configuration = { schemaVersion: 1 as const, source: 'published' as const, revision, snapshot }
    const initial: AppSnapshot = {
      ...state([]), overlay: { type: 'cup', view: 'weekly' },
      weeklyCupMenu: { status: 'ready', week, configuration, courses: [remote] },
      weeklyCupLoading: false,
    }
    const callbacks = { ...actions(), trainRound: vi.fn() }
    const loadingOverlay = createCupModal({ ...initial, weeklyCupLoading: true }, callbacks, undefined, { account: null })
    expect(loadingOverlay.querySelector<HTMLButtonElement>('[data-action="train-cup-round-1"]')?.disabled).toBe(true)
    const overlay = createCupModal(initial, callbacks, undefined, { account: null })
    const train = overlay.querySelector<HTMLButtonElement>('[data-action="train-cup-round-1"]')
    expect(train?.disabled).toBe(false)
    expect(train?.getAttribute('aria-label')).toBe('Train round 2: Training harbor')
    train?.click()
    expect(callbacks.trainRound).toHaveBeenCalledExactlyOnceWith(week, revision, 1, { kind: 'leader' })
    expect(callbacks.startWeekly).not.toHaveBeenCalled()
    expect(overlay.textContent).toContain('without using a Cup attempt')
  } finally { vi.useRealTimers() }
})

it('trains a Weekly Cup round with the selected verified rival', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const week = Date.now() / 86400000
    const snapshot = { ...weeklyCup(week), trackIds: [track.id], scoring: VERIFIED_CUP_SCORING }
    const revision = 'b'.repeat(64)
    const callbacks = { ...actions(), trainRound: vi.fn() }
    const overlay = createCupModal({ ...state([]), overlay: { type: 'cup', view: 'weekly' },
      weeklyCupMenu: { status: 'ready', week, courses: [track], configuration: { schemaVersion: 1, source: 'published', revision, snapshot } } },
    { ...callbacks, readVerified: vi.fn(async () => null) }, undefined, { account: { userId: '123', progress: null } })
    await vi.waitFor(() => expect(overlay.querySelector('[data-action="change-cup-rival"]')).not.toBeNull())
    overlay.querySelector<HTMLButtonElement>('[data-action="change-cup-rival"]')?.click()
    overlay.querySelector<HTMLButtonElement>('[data-action="cup-rival-personal"]')?.click()
    overlay.querySelector<HTMLButtonElement>('[data-action="train-cup-round-0"]')?.click()
    expect(callbacks.trainRound).toHaveBeenCalledExactlyOnceWith(week, revision, 0, { kind: 'personal' })
  } finally { vi.useRealTimers() }
})

it('cannot train an unavailable remote course from an arbitrary local track or a stale manifest', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(Date.UTC(2026, 11, 14))
    const week = Date.now() / 86400000
    const remote = freezeCupCourse({ ...track, name: 'Training harbor' }, `official-event-${'a'.repeat(64)}`)
    const snapshot = { ...weeklyCup(week), trackIds: [remote.id], scoring: VERIFIED_CUP_SCORING }
    const configuration = { schemaVersion: 1 as const, source: 'published' as const, revision: 'b'.repeat(64), snapshot }
    const initial: AppSnapshot = {
      ...state([]), overlay: { type: 'cup', view: 'weekly' }, tracks: [remote],
      weeklyCupMenu: { status: 'ready', week, configuration, courses: [], courseStatus: 'loading' },
    }
    const callbacks = { ...actions(), trainRound: vi.fn() }
    const train = createCupModal(initial, callbacks).querySelector<HTMLButtonElement>('[data-action="train-cup-round-0"]')
    expect(train?.disabled).toBe(true)
    train?.click()
    expect(callbacks.trainRound).not.toHaveBeenCalled()
    expect(createCupModal({ ...initial, weeklyCupMenu: { status: 'unavailable', week } }, callbacks)
      .querySelector('[data-action="train-cup-round-0"]')).toBeNull()
    vi.setSystemTime(snapshot.endsAt)
    expect(createCupModal(initial, callbacks).querySelector('.cup-train-round')).toBeNull()
  } finally { vi.useRealTimers() }
})

function checkPreparationLayout(overlay: HTMLElement) {
  const bodyChildren = [...overlay.querySelectorAll('.modal-body > *')]
  const rules = overlay.querySelector<HTMLElement>('.cup-prep-rules')
  expect(rules?.hidden).toBe(true)
  expect(rules?.querySelector('.cup-collectible-reward')).toBeTruthy()
  expect(bodyChildren[1]?.classList.contains('cup-weekly-lineup-surface')).toBe(true)
  expect(overlay.querySelector('.cup-event-overview, .cup-rank-lockup')).toBeNull()
  const toggle = overlay.querySelector<HTMLButtonElement>('[data-action="cup-rules"]')
  const body = overlay.querySelector<HTMLElement>('.modal-body')
  if (!toggle || !body || !rules) throw new Error('Missing weekly Cup rules controls')
  expect(toggle.getAttribute('aria-controls')).toBe(rules.id)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  body.scrollTop = 100
  toggle.click()
  expect(body.scrollTop).toBe(0)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(rules.hidden).toBe(false)
  expect(overlay.dataset.featuredCar).toBe('blue')
}

it.each([1, 2, 3, 4])('pairs each of %i Cup routes with its own conditions and training action', count => {
  const week = Date.UTC(2026, 11, 14) / 86400000
  const tracks = OFFICIAL_CIRCUITS.slice(0, count).map(course => course.track)
  const roundSettings = tracks.map((_, index) => index % 2 === 0
    ? { laps: 1, lighting: 'day', weather: 'clear' } as const
    : { laps: 3, lighting: 'night', weather: 'thunderstorm' } as const)
  const snapshot = { ...weeklyCup(week), trackIds: tracks.map(course => course.id), roundSettings, scoring: VERIFIED_CUP_SCORING }
  const revision = 'b'.repeat(64)
  const callbacks = { ...actions(), trainRound: vi.fn() }
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(snapshot.startsAt)
    const overlay = createCupModal({
      ...state([]), overlay: { type: 'cup', view: 'weekly' },
      weeklyCupMenu: { status: 'ready', week, courses: [], configuration: { schemaVersion: 1, source: 'published', revision, snapshot } },
    }, callbacks)
    const rows = overlay.querySelectorAll('.cup-weekly-lineup > li')
    expect(rows).toHaveLength(count)
    rows.forEach((row, index) => {
      expect(row.querySelector('.cup-track-name')?.textContent).toBe(tracks[index]?.name)
      const conditions = row.querySelector('.cup-round-conditions')
      expect(conditions?.textContent).toBe(index % 2 === 0 ? '1 lap · day · Clear' : '3 laps · night · Thunderstorm')
      expect(conditions?.querySelectorAll('svg[aria-hidden="true"]')).toHaveLength(index % 2 === 0 ? 1 : 2)
      row.querySelector<HTMLButtonElement>('.cup-train-round')?.click()
      expect(callbacks.trainRound).toHaveBeenNthCalledWith(index + 1, week, revision, index, { kind: 'leader' })
    })
    expect(callbacks.startWeekly).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})
