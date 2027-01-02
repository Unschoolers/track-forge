import { createAppSnapshot } from '../fixtures/visualAppSnapshot'
import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import { createRaceSetupModal } from '@/ui/modals/raceSetupModal'
import { createResultsModal } from '@/ui/modals/resultsModal'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { createPlayerBuilds, DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { newQuestLedger } from '@/domain/progression/quests'
import { courseIdentity } from '@/application/race/raceRecords'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import type { AppSnapshot } from '@/application/appState'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { createNearbyRaceModal } from '@/ui/modals/nearbyRaceModal'
import type { RaceResult } from '@/application/race/raceSession'

const track = createStarterTrack(asTrackId('ghost-ui'), 1)
const state = createAppSnapshot(track, { overlay: { type: 'race-setup' } })
const actions = () => ({ close: vi.fn(), preferences: vi.fn(), lighting: vi.fn(), start: vi.fn(), options: vi.fn() })
describe('Shared race preparation', () => {
  it('shows ranked setup only when available and prevents duplicate starts while issuing', () => {
    const callbacks = { ...actions(), startRanked: vi.fn() }
    const modal = createRaceSetupModal(state, callbacks)
    expect(modal.querySelector('[data-action="setup-start-ranked"]')).toBeNull()
    const available = { ...state, rankedSetupAvailable: true }
    createRaceSetupModal(available, callbacks, null, { flyover: undefined, availableSetups: undefined, existing: modal })
    const control = modal.querySelector<HTMLButtonElement>('[data-action="setup-start-ranked"]')
    expect(control).not.toBeNull()
    control?.click()
    expect(callbacks.startRanked).toHaveBeenCalledOnce()
    createRaceSetupModal({ ...available, rankedRun: { kind: 'issuing' } }, callbacks, null, { flyover: undefined, availableSetups: undefined, existing: modal })
    expect(control?.disabled).toBe(true)
    expect(modal.querySelector<HTMLButtonElement>('[data-action="setup-start"]')?.disabled).toBe(true)
    createRaceSetupModal(state, callbacks, null, { flyover: undefined, availableSetups: undefined, existing: modal })
    expect(modal.querySelector('[data-action="setup-start-ranked"]')).toBeNull()
    expect(modal.querySelector<HTMLButtonElement>('[data-action="setup-start"]')?.disabled).toBe(false)
  })

  it('distinguishes local finish, explicit submission, failure and server receipt', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name, playerPlace: 1,
      playerTime: 2.1, newRecord: true, standings: [], highScores: [] }
    const callbacks = { retry: vi.fn(), home: vi.fn(), submitRanked: vi.fn() }
    expect(createResultsModal(result, callbacks).querySelector('.ranked-result-status')).toBeNull()
    const ready = createResultsModal(result, { ...callbacks, ranked: { kind: 'ready' } })
    expect(ready.querySelector('.ranked-result-status')?.textContent).not.toContain('Server verified')
    ready.querySelector<HTMLButtonElement>('[data-action="results-submit-ranked"]')?.click()
    expect(callbacks.submitRanked).toHaveBeenCalledOnce()
    const saving = createResultsModal(result, { ...callbacks, ranked: { kind: 'saving' } })
    expect(saving.textContent).toContain('Stay here')
    expect(saving.querySelector<HTMLButtonElement>('[data-action="results-home"]')?.disabled).toBe(true)
    expect(saving.querySelector<HTMLButtonElement>('[data-action="retry-race"]')?.disabled).toBe(true)
    const queued = createResultsModal(result, { ...callbacks, ranked: { kind: 'queued' } })
    expect(queued.textContent).toContain('Verification will retry automatically')
    expect(queued.querySelector<HTMLButtonElement>('[data-action="results-home"]')?.disabled).toBe(false)
    expect(queued.querySelector<HTMLButtonElement>('[data-action="retry-race"]')?.textContent).toContain('RACE AGAIN')
    expect(queued.textContent).not.toContain('discards this proof')
    expect(queued.querySelector('[data-action="results-submit-ranked"]')).toBeNull()
    const failed = createResultsModal(result, { ...callbacks, ranked: { kind: 'failed', message: 'Unavailable', retryable: true } })
    expect(failed.querySelector('[data-action="results-submit-ranked"]')?.textContent).toBe('Retry verification')
    const expired = createResultsModal(result, { ...callbacks, ranked: { kind: 'failed', message: 'Session expired', retryable: false } })
    expect(expired.querySelector('.ranked-result-status')?.textContent).toContain('Session expired')
    expect(expired.querySelector('[data-action="results-submit-ranked"]')).toBeNull()
    const verified = createResultsModal(result, { ...callbacks, ranked: { kind: 'verified',
      receipt: { leaderboardId: 'd'.repeat(64), timeMicros: 2_000_000 } } })
    expect(verified.querySelector('.ranked-result-status')?.textContent).toContain('Server verified')
    expect(verified.querySelector('[data-action="results-submit-ranked"]')).toBeNull()
  })

  it('keeps lighting and weather controls independent across in-place updates', () => {
    const callbacks = { ...actions(), weather: vi.fn() }
    const modal = createRaceSetupModal(state, callbacks)
    const row = modal.querySelector('.setup-lighting-weather-row')
    const weather = row?.querySelector<HTMLButtonElement>('[data-action="weather-toggle"]')
    const lighting = row?.querySelector<HTMLButtonElement>('[data-action="lighting-toggle"]')
    expect(weather?.dataset.weather).toBe('clear')
    weather?.click()
    expect(callbacks.weather).toHaveBeenCalledWith('thunderstorm')
    expect(callbacks.lighting).not.toHaveBeenCalled()
    const updated = createRaceSetupModal({ ...state, raceWeather: 'thunderstorm' }, callbacks, null, { flyover: undefined, availableSetups: undefined, existing: modal })
    expect(updated).toBe(modal)
    expect(row?.querySelector('[data-action="weather-toggle"]')).toBe(weather)
    expect(row?.querySelector('[data-action="lighting-toggle"]')).toBe(lighting)
    expect(weather?.dataset.weather).toBe('thunderstorm')
    expect(lighting?.dataset.lightingMode).toBe(track.lighting)
    lighting?.click()
    expect(callbacks.lighting).toHaveBeenCalledOnce()
    expect(callbacks.weather).toHaveBeenCalledOnce()
  })

  it('updates the retained car choice when only the equipped finish changes', () => {
    const callbacks = actions()
    const base = { ...state, preferences: { ...state.preferences, car: 'yellow' as const } }
    const appearances = { ...raceShopAppearances(base), yellow: { car: 'yellow' as const, paint: 'blue' as const, finish: 'matte' as const } }
    const initial = { ...base, raceShopAppearances: appearances }
    const modal = createRaceSetupModal(initial, callbacks)
    const choice = modal.querySelector<HTMLButtonElement>('[data-car="yellow"]')
    const image = choice?.querySelector('img')
    expect(image?.getAttribute('data-finish')).toBe('matte')

    const updated = { ...initial, raceShopAppearances: {
      ...appearances, yellow: { ...appearances.yellow, finish: 'metallic' as const },
    } }
    createRaceSetupModal(updated, callbacks, null, { existing: modal })
    expect(modal.querySelector('[data-car="yellow"]')).toBe(choice)
    expect(choice?.querySelector('img')).not.toBe(image)
    expect(choice?.querySelector('img')?.getAttribute('data-finish')).toBe('metallic')

    const updatedImage = choice?.querySelector('img')
    createRaceSetupModal({ ...updated, preferences: { ...updated.preferences, car: 'red' } }, callbacks, null, { existing: modal })
    expect(choice?.querySelector('img')).toBe(updatedImage)
    choice?.click()
    expect(callbacks.preferences).toHaveBeenCalledWith(updated.preferences)
  })

  it('refreshes paint names on the retained pickup when loading and clearing the garage', () => {
    const callbacks = actions()
    const modal = createRaceSetupModal(state, callbacks)
    const pickup = modal.querySelector('[data-car="yellow"]')
    const ledger = { ...newQuestLedger(0), paintGarage: { yellow: { owned: ['blue'], equipped: 'blue' } } } as const
    createRaceSetupModal({ ...state, quests: { ledger, error: null } }, callbacks, null, { flyover: undefined, availableSetups: [], existing: modal })
    expect(pickup?.getAttribute('aria-label')).toBe('Pickup, Blue paint')
    expect(pickup?.querySelector('.car-choice-paint')?.textContent).toBe('Blue paint')
    createRaceSetupModal(state, callbacks, null, { flyover: undefined, availableSetups: [], existing: modal })
    expect(modal.querySelector('[data-car="yellow"]')).toBe(pickup)
    expect(pickup?.getAttribute('aria-label')).toBe('Pickup')
    expect(pickup?.querySelector('.car-choice-paint')).toBeNull()
  })

  it('updates and removes car mastery and ghost tooltips without replacing the selected control', () => {
    const callbacks = actions()
    const modal = createRaceSetupModal(state, callbacks)
    const blue = modal.querySelector<HTMLButtonElement>('[data-car="blue"]')
    expect(blue?.title).toContain('Top speed: 5 of 10 points')
    const career: NonNullable<AppSnapshot['career']> = {
      owner: 'player', readOnly: false, error: null,
      progress: { totalXp: 300, mastery: { [courseIdentity(track)]: {
        winningCars: ['blue'], hardWin: false, cleanFinish: false, beatPersonalGhost: false,
      } } },
    }
    createRaceSetupModal({ ...state, career }, callbacks, null, { flyover: undefined, availableSetups: [{ car: 'blue', laps: 2 }], existing: modal })
    expect(modal.querySelector('[data-car="blue"]')).toBe(blue)
    expect(blue?.querySelector('.setup-ghost-indicator')).not.toBeNull()
    expect(blue?.querySelector('.setup-mastery-indicator')).not.toBeNull()
    expect(blue?.title).toContain('Ghost available')
    expect(blue?.title).toContain('Won a race')
    createRaceSetupModal(state, callbacks, null, { flyover: undefined, availableSetups: [], existing: modal })
    expect(modal.querySelector('[data-car="blue"]')).toBe(blue)
    expect(blue?.querySelector('.setup-ghost-indicator')).toBeNull()
    expect(blue?.querySelector('.setup-mastery-indicator')).toBeNull()
    expect(blue?.title).toContain('Top speed: 5 of 10 points')
    expect(blue?.title).not.toContain('Ghost available')
    expect(blue?.title).not.toContain('Won a race')
    expect(blue?.getAttribute('aria-description')).toBe(blue?.title)
  })

  it('refreshes map mastery without replacing the preview or leaving another account’s stars', () => {
    const callbacks = { ...actions(), masteryEligible: true }
    const preview = document.createElement('div')
    preview.className = 'race-flyover-panel'
    const career: NonNullable<AppSnapshot['career']> = {
      owner: 'player', readOnly: false, error: null,
      progress: { totalXp: 865, mastery: { [courseIdentity(track)]: {
        winningCars: ['blue'], hardWin: true, cleanFinish: true, beatPersonalGhost: false,
      } } },
    }
    const modal = createRaceSetupModal({ ...state, career }, callbacks, null, { flyover: preview })
    const stars = preview.querySelector('.map-mastery')
    expect(stars?.querySelectorAll('[data-earned="true"]')).toHaveLength(3)
    expect(stars?.querySelectorAll('.mastery-star-slot')).toHaveLength(5)
    createRaceSetupModal({ ...state, career }, callbacks, null, { flyover: preview, availableSetups: undefined, existing: modal })
    expect(preview.querySelector('.map-mastery')).toBe(stars)
    createRaceSetupModal({ ...state, career: { ...career, owner: 'other', progress: { totalXp: 0, mastery: {} } } }, callbacks, null, { flyover: preview, availableSetups: undefined, existing: modal })
    expect(preview.querySelectorAll('[data-earned="true"]')).toHaveLength(0)
    createRaceSetupModal(state, callbacks, null, { flyover: preview, availableSetups: undefined, existing: modal })
    expect(preview.querySelector('.map-mastery')).toBeNull()
    expect(modal.querySelector('.race-flyover-panel')).toBe(preview)
  })

  it('does not promise mastery on short courses', () => {
    const preview = document.createElement('div')
    preview.className = 'race-flyover-panel'
    const career = { owner: 'player', readOnly: false, error: null, progress: { totalXp: 0, mastery: {} } }
    createRaceSetupModal({ ...state, career }, { ...actions(), masteryEligible: false }, null, { flyover: preview })
    expect(preview.textContent).toContain('Course too short for Career mastery')
    expect(preview.querySelector('.mastery-star-slot')).toBeNull()
  })

  it('shares the preview and car choices while retaining each race preparation layout', () => {
    const preview = () => {
      const panel = document.createElement('div')
      panel.className = 'race-flyover-panel'
      return panel
    }
    const solo = createRaceSetupModal(state, actions(), null, { flyover: preview() })
    const nearby = {
      snapshot: () => ({
        phase: 'lobby', purpose: 'race', role: 'host', track: track.name,
        lobbyTrack: track, lighting: 'day', laps: 2, localCar: 'blue',
        localReady: false, readyPending: false, unlockPending: false,
        lobbyPlayers: [{ slot: 0, car: 'blue', name: 'Host', accepted: false, choice: 0 }],
      }),
      localSlot: () => 0, selectLobbyCar: vi.fn(), setLobbyReady: vi.fn(),
    } as unknown as NearbyRace
    const multi = createNearbyRaceModal(nearby, {
      close: vi.fn(), chooseTrack: vi.fn(), configureCup: vi.fn(), scan: vi.fn(),
      saveTrack: vi.fn(), declineTrack: vi.fn(), connectByIp: vi.fn(), downloadDiagnostics: vi.fn(async () => true),
    }, undefined, preview())
    for (const modal of [solo, multi]) {
      expect(modal.classList.contains('race-preparation-modal')).toBe(true)
      expect(modal.querySelector('.race-preparation-body > .race-flyover-panel')).not.toBeNull()
      expect(modal.querySelectorAll('.race-preparation-picker .car-choice')).toHaveLength(4)
    }
    const soloChoices = [...solo.querySelectorAll<HTMLButtonElement>('.car-picker .car-choice')]
    const multiChoices = [...multi.querySelectorAll<HTMLButtonElement>('.car-picker .car-choice')]
    const sharedChoice = (choice: HTMLButtonElement) => ({
      car: choice.dataset.car, action: choice.dataset.action, active: choice.getAttribute('aria-pressed'),
      image: choice.querySelector('.car-silhouette')?.outerHTML,
      tuning: [...choice.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(stat => [stat.dataset.attribute, stat.dataset.points]),
    })
    expect(soloChoices.map(sharedChoice)).toEqual(multiChoices.map(sharedChoice))
    expect(solo.querySelectorAll('.car-choice-tuning')).toHaveLength(4)
    expect(multi.querySelectorAll('.car-choice-tuning')).toHaveLength(4)
    expect(multi.querySelectorAll('.car-tuning-stat')).toHaveLength(20)
    expect(solo.querySelector('.selected-race-car, .car-summary, .car-stat-meter')).toBeNull()
    expect([...multi.querySelectorAll<HTMLElement>('.car-tuning-stat')].slice(0, 5).map(stat => stat.dataset.attribute))
      .toEqual(['speed', 'acceleration', 'handling', 'braking', 'offroad'])
    expect(solo.querySelector('[data-action="setup-start"]')).not.toBeNull()
    const footerButtons = [...solo.querySelectorAll<HTMLButtonElement>('.modal-footer button')]
    expect(footerButtons).toHaveLength(1)
    expect(footerButtons.map(button => button.textContent)).toEqual(['Start Race'])
    expect(solo.querySelector('.modal-header [aria-label="Back"]')).not.toBeNull()
    expect(solo.querySelector('.modal-header [data-action="setup-options"]')).not.toBeNull()
    const group = solo.querySelector('.setup-settings-group')
    expect(group?.getAttribute('data-ui-surface')).toBe('glass')
    expect(group?.querySelector('[data-action="mode-cycle"]')).not.toBeNull()
    expect(group?.querySelector('[data-action="laps-increase"]')).not.toBeNull()
    expect(group?.querySelector('[data-action="lighting-toggle"]')).toBeNull()
    expect(footerButtons.every(button => !button.hidden && button.tabIndex >= 0)).toBe(true)
    expect(solo.querySelector('[data-action="nearby-ready"]')).toBeNull()
    expect(multi.querySelector('[data-action="nearby-ready"]')).not.toBeNull()
    expect(multi.querySelector('[data-action="setup-start"]')).toBeNull()
    expect(multi.querySelector('[data-action="mode-ghost"]')).toBeNull()
    expect(solo.querySelector('.nearby-lobby-roster')).toBeNull()
  })
})

describe('Ghost Race setup', () => {
  it('offers opt-in solo Boost Practice on circuit and point-to-point routes', () => {
    const callbacks = actions()
    const circuit = createRaceSetupModal(state, callbacks, null)
    const choice = circuit.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')
    expect(choice?.dataset.raceMode).toBe('normal')
    expect(choice?.dataset.availableModes).toBe('normal boost-practice')
    choice?.click()
    expect(callbacks.preferences).toHaveBeenCalledWith({ ...state.preferences, raceMode: 'boost-practice' })
    const selected = createRaceSetupModal({ ...state, preferences: { ...state.preferences, raceMode: 'boost-practice' } }, callbacks, null)
    expect(selected.textContent).toContain('unranked Arcade run')
    expect(selected.textContent).toContain('Tap and release BRAKE while turning at speed')
    expect(selected
      .querySelector('[data-action="setup-start"]')?.textContent).toBe('Start Boost Practice')
    const open = createRaceSetupModal({ ...state, currentTrack: { ...track, routeKind: 'point-to-point' } }, callbacks, null)
    expect(open.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')?.dataset.availableModes).toContain('boost-practice')
  })

  it('steps between valid laps in place and indicates saved car/lap combinations', () => {
    const callbacks = actions()
    const setups = [{ car: 'blue' as const, laps: 3 }, { car: 'red' as const, laps: 1 }]
    const modal = createRaceSetupModal(state, callbacks, null, { flyover: undefined, availableSetups: setups })
    const value = modal.querySelector<HTMLOutputElement>('[data-race-laps]')
    const plus = modal.querySelector<HTMLButtonElement>('[data-action="laps-increase"]')
    const minus = modal.querySelector<HTMLButtonElement>('[data-action="laps-decrease"]')
    expect(modal.querySelector('[data-action="difficulty-hard"]')).toBeNull()
    expect(value?.dataset.raceLaps).toBe('2')
    expect(modal.textContent).not.toContain('Ghost available:')
    expect(modal.querySelector('[data-car="blue"] .setup-ghost-indicator')).not.toBeNull()
    expect(value?.querySelector('.setup-ghost-indicator')).toBeNull()
    expect(modal.querySelector('[data-car="red"] .setup-ghost-indicator')).not.toBeNull()
    expect(modal.querySelector('[data-car="yellow"] .setup-ghost-indicator')).toBeNull()
    plus?.click()
    expect(callbacks.preferences).toHaveBeenLastCalledWith({ ...state.preferences, raceLaps: 3 })
    const changed = { ...state, preferences: { ...state.preferences, raceLaps: 3 as const } }
    expect(createRaceSetupModal(changed, callbacks, null, { flyover: undefined, availableSetups: setups, existing: modal })).toBe(modal)
    expect(modal.querySelector('[data-race-laps]')).toBe(value)
    expect(modal.querySelector('[data-action="laps-increase"]')).toBe(plus)
    expect(value?.querySelector('.setup-ghost-indicator')).not.toBeNull()
    expect(plus?.disabled).toBe(false)
    plus?.click()
    expect(callbacks.preferences).toHaveBeenLastCalledWith({ ...state.preferences, raceLaps: 4 })
    createRaceSetupModal({ ...changed, preferences: { ...changed.preferences, raceLaps: 10 } }, callbacks, null, { flyover: undefined, availableSetups: setups, existing: modal })
    expect(value?.dataset.raceLaps).toBe('10')
    expect(plus?.disabled).toBe(true)
    minus?.click()
    expect(callbacks.preferences).toHaveBeenLastCalledWith({ ...state.preferences, raceLaps: 9 })
    createRaceSetupModal({ ...changed, preferences: { ...changed.preferences, raceLaps: 1 } }, callbacks, null, { flyover: undefined, availableSetups: setups, existing: modal })
    expect(minus?.disabled).toBe(true)
    plus?.click()
    expect(callbacks.preferences).toHaveBeenLastCalledWith({ ...state.preferences, raceLaps: 2 })
    const open = createRaceSetupModal({ ...state, currentTrack: { ...track, routeKind: 'point-to-point' } }, callbacks)
    expect(open.querySelector('[data-action="laps-increase"]')).toBeNull()
  })

  it('puts the course first and keeps the car picker and actions mounted when switching cars', () => {
    const callbacks = { ...actions(), garage: vi.fn(), appearance: vi.fn() }
    const preview = document.createElement('div')
    preview.className = 'race-flyover-panel'
    const modal = createRaceSetupModal(state, callbacks, null, { flyover: preview })
    const picker = modal.querySelector('.race-preparation-picker')
    const red = picker?.querySelector<HTMLButtonElement>('[data-action="car-red"]')
    expect(modal.querySelector('.race-preparation-body')?.firstElementChild).toBe(preview)
    expect(picker?.querySelector('.car-choice.active')?.getAttribute('data-car')).toBe('blue')
    const carActions = picker?.querySelector('.setup-car-actions')
    const garage = requireFixture(carActions?.querySelector<HTMLButtonElement>('[data-action="setup-garage"]'))
    const appearance = requireFixture(carActions?.querySelector<HTMLButtonElement>('[data-action="setup-appearance"]'))
    red?.click()
    const preferences = { ...state.preferences, car: 'red' as const }
    expect(callbacks.preferences).toHaveBeenCalledWith(preferences)
    createRaceSetupModal({ ...state, preferences }, callbacks, null, { flyover: preview, existing: modal })
    expect(modal.querySelector('.race-preparation-body')?.firstElementChild).toBe(preview)
    expect(modal.querySelector('.race-preparation-picker')).toBe(picker)
    expect(red?.getAttribute('aria-pressed')).toBe('true')
    expect(picker?.querySelector('.car-choice.active')).toBe(red)
    expect(picker?.querySelector('[data-action="setup-garage"]')).toBe(garage)
    expect(picker?.querySelector('[data-action="setup-appearance"]')).toBe(appearance)
    expect(callbacks.start).not.toHaveBeenCalled()
  })

  it('shows the saved tuning points for each car, updates them in place, and uses factory points if unset', () => {
    const callbacks = actions()
    const playerBuilds = createPlayerBuilds({
      ...DEFAULT_PLAYER_BUILDS,
      blue: { speed: 8, acceleration: 5, handling: 4, braking: 3, offroad: 5 },
      red: { speed: 6, acceleration: 7, handling: 5, braking: 4, offroad: 3 },
    })
    const tuned = { ...state, preferences: { ...state.preferences, playerBuilds } }
    const modal = createRaceSetupModal(tuned, callbacks)
    const blue = requireFixture(modal.querySelector<HTMLButtonElement>('[data-car="blue"]'))
    const meters = (car: string) => [...modal.querySelectorAll<HTMLElement>(`[data-car="${car}"] .car-tuning-stat`)]
    for (const [car, points] of Object.entries({ blue: [8, 5, 4, 3, 5], red: [6, 7, 5, 4, 3], green: [5, 5, 5, 5, 5], yellow: [5, 5, 5, 5, 5] })) {
      expect(meters(car).map(meter => meter.dataset.attribute)).toEqual(['speed', 'acceleration', 'handling', 'braking', 'offroad'])
      expect(meters(car).map(meter => Number(meter.dataset.points))).toEqual(points)
      expect(meters(car).map(meter => meter.querySelector('.car-tuning-letter')?.textContent)).toEqual(['T', 'A', 'H', 'B', 'O'])
    }
    expect(blue.querySelector('.car-choice-tuning')?.getAttribute('aria-hidden')).toBe('true')
    expect(blue.getAttribute('aria-description')).toContain('Top speed: 8 of 10 points')
    expect(blue.getAttribute('aria-description')).toContain('Braking: 3 of 10 points')

    createRaceSetupModal(state, callbacks, null, { existing: modal })
    expect(modal.querySelector('[data-car="blue"]')).toBe(blue)
    expect(meters('blue').map(meter => Number(meter.dataset.points))).toEqual([5, 5, 5, 5, 5])
    expect(blue.getAttribute('aria-description')).toContain('Top speed: 5 of 10 points')
    expect(blue.getAttribute('aria-description')).not.toContain('Top speed: 8 of 10 points')
    expect(callbacks.preferences).not.toHaveBeenCalled()
  })

  it('uses independent Tune and Appearance actions with one standard start action', () => {
    const callbacks = { ...actions(), garage: vi.fn(), appearance: vi.fn() }
    const modal = createRaceSetupModal(state, callbacks)
    const garage = modal.querySelector<HTMLButtonElement>('[data-action="setup-garage"]')
    const appearance = modal.querySelector<HTMLButtonElement>('[data-action="setup-appearance"]')
    expect(garage?.textContent).toBe('Tune')
    expect(appearance?.textContent).toBe('Appearance')
    expect(modal.querySelector('[data-action="setup-start"]')?.textContent).toBe('Start Race')
    garage?.click()
    expect(callbacks.garage).toHaveBeenCalledOnce()
    expect(callbacks.appearance).not.toHaveBeenCalled()
    appearance?.click()
    expect(callbacks.appearance).toHaveBeenCalledOnce()
    expect(callbacks.garage).toHaveBeenCalledOnce()
    expect(callbacks.start).not.toHaveBeenCalled()
    modal.querySelector<HTMLButtonElement>('[data-action="setup-options"]')?.click()
    expect(callbacks.options).toHaveBeenCalledOnce()
    modal.querySelector<HTMLButtonElement>('[aria-label="Back"]')?.click()
    expect(callbacks.close).toHaveBeenCalledOnce()
  })

  it('labels the selected difficulty and distinguishes circuits from point-to-point routes', () => {
    const callbacks = actions()
    const circuit = createRaceSetupModal(state, callbacks)
    const context = circuit.querySelector<HTMLElement>('.race-preparation-body > .setup-race-context')
    expect(context?.querySelector('.setup-context-route')?.textContent).toBe('Circuit')
    expect(context?.querySelector('.setup-context-difficulty')?.textContent).toBe('Difficulty · Medium')
    expect(context?.getAttribute('aria-label')).toBe('Circuit. Difficulty: Medium')
    const preview = document.createElement('div')
    preview.className = 'race-flyover-panel'
    createRaceSetupModal(state, callbacks, null, { flyover: preview, existing: circuit })
    expect(circuit.querySelector('.race-preparation-body')?.firstElementChild).toBe(preview)
    expect(circuit.querySelector('.race-flyover-panel > .setup-race-context')).toBe(context)
    expect(circuit.querySelector('.race-preparation-body > .setup-race-context')).toBeNull()

    const pointToPoint = createRaceSetupModal({ ...state,
      currentTrack: { ...track, routeKind: 'point-to-point' },
    }, callbacks)
    expect(pointToPoint.querySelector('.setup-context-route')?.textContent).toBe('Point-to-point · Single run')
    expect(pointToPoint.querySelector('.setup-context-difficulty')?.textContent).toBe('Difficulty · Medium')
  })

  it('skips unavailable Ghost Race without redundant explanatory copy', () => {
    const callbacks = actions()
    const modal = createRaceSetupModal(state, callbacks, null)
    const mode = modal.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')
    expect(mode?.dataset.availableModes).toBe('normal boost-practice')
    expect(mode?.dataset.raceMode).toBe('normal')
    expect(modal.textContent).not.toContain('Finish a race on this layout to save a ghost.')
    mode?.click()
    expect(callbacks.preferences).toHaveBeenCalledWith({ ...state.preferences, raceMode: 'boost-practice' })
  })

  it('indicates the saved ghost car without redundant explanatory copy', () => {
    const modal = createRaceSetupModal(state, actions(), { kind: 'different-setup', setup: { car: 'green', laps: 1 } })
    expect(modal.textContent).not.toContain('Saved ghost: Rally hatch · 1 lap')
    expect(modal.querySelector('[data-car="green"] .setup-ghost-indicator')).not.toBeNull()
    expect(modal.querySelector('[data-race-laps] .setup-ghost-indicator')).toBeNull()
    expect(modal.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')?.dataset.availableModes).not.toContain('ghost')
  })
  it('offers the saved target and dispatches the selected race mode', () => {
    const callbacks = actions()
    const modal = createRaceSetupModal(state, callbacks, 62.345)
    const ghost = modal.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')
    expect(ghost?.disabled).toBe(false)
    expect(modal.textContent).not.toContain('01:02.345')
    expect(modal.textContent).not.toContain('Ghost Race is you against your replay')
    expect(modal.querySelector('[data-race-laps] .setup-ghost-indicator')).not.toBeNull()
    ghost?.click()
    expect(callbacks.preferences).toHaveBeenCalledWith({ ...state.preferences, raceMode: 'ghost' })
    const selected = createRaceSetupModal({ ...state, preferences: {
      ...state.preferences, raceMode: 'ghost',
    } }, callbacks, 62.345)
    expect(selected.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')?.dataset.raceMode).toBe('ghost')
    expect(selected.querySelector('[data-action="setup-start"]')?.textContent).toBe('Start Ghost Race')
    const stale = createRaceSetupModal({ ...state, preferences: {
      ...state.preferences, raceMode: 'ghost',
    } }, callbacks, null)
    expect(stale.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')?.dataset.raceMode).toBe('normal')
  })
  it('shows creator ghost time, car and lap rules before the recipient starts', () => {
    const challenged = { ...track, creatorChallenge: {
      car: 'red' as const, laps: 1 as const, time: 61.25,
      frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 61.25, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
      ],
    } }
    const callbacks = actions()
    const initial = { ...state, currentTrack: challenged, preferences: { ...state.preferences, raceMode: 'ghost' as const, raceLaps: 1 as const } }
    const modal = createRaceSetupModal(initial, callbacks, 63)
    const tap = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)?.click()
    const creator = modal.querySelector('[data-action="ghost-creator"]')
    expect(creator?.textContent).toContain('Muscle car · 1 lap')
    expect(creator?.textContent).toContain('01:01.250')
    expect(creator?.getAttribute('aria-pressed')).toBe('false')
    expect(modal.querySelector('[data-action="ghost-personal"]')?.textContent).toContain('01:03.000')
    tap('setup-start')
    expect(callbacks.start).toHaveBeenLastCalledWith()
    tap('ghost-creator')
    createRaceSetupModal(initial, callbacks, 63, { existing: modal })
    expect(creator?.getAttribute('aria-pressed')).toBe('true')
    tap('setup-start')
    expect(callbacks.start).toHaveBeenLastCalledWith('creator')
    createRaceSetupModal({ ...initial, preferences: { ...initial.preferences, car: 'green' } }, callbacks, 64, { existing: modal })
    expect(creator?.getAttribute('aria-pressed')).toBe('false')
    tap('setup-start')
    expect(callbacks.start).toHaveBeenLastCalledWith()
  })
  it('offers a first personal time without automatically selecting the creator', () => {
    const challenged = { ...track, creatorChallenge: { car: 'red' as const, laps: 1 as const, time: 61.25, frames: [] } }
    const callbacks = actions()
    const initial = { ...state, currentTrack: challenged }
    const modal = createRaceSetupModal(initial, callbacks, null)
    const tap = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)?.click()
    expect(modal.textContent).toContain('Set personal best')
    tap('ghost-creator')
    const preferences = { ...state.preferences, raceMode: 'ghost' as const, raceLaps: 1 as const }
    expect(callbacks.preferences).toHaveBeenCalledWith(preferences)
    createRaceSetupModal({ ...initial, preferences }, callbacks, null, { existing: modal })
    expect(modal.querySelector('[data-action="setup-start"]')?.textContent).toBe('Race Creator')
    tap('setup-start')
    expect(callbacks.start).toHaveBeenCalledWith('creator')
    tap('ghost-personal')
    expect(callbacks.preferences).toHaveBeenLastCalledWith({ ...preferences, raceMode: 'normal' })
  })
  it('restores the creator opponent for a prepared rematch and records an explicit switch', () => {
    const challenged = { ...track, creatorChallenge: { car: 'red' as const, laps: 1 as const, time: 61.25, frames: [] } }
    const preferences = { ...state.preferences, raceMode: 'ghost' as const, raceLaps: 1 as const }
    const initial = { ...state, currentTrack: challenged, preferences,
      raceAgainSelection: { trackId: track.id, choices: preferences, ghostOpponent: 'creator' as const } }
    const callbacks = actions()
    const modal = createRaceSetupModal(initial, callbacks, null)
    const creator = modal.querySelector<HTMLButtonElement>('[data-action="ghost-creator"]')
    expect(creator?.getAttribute('aria-pressed')).toBe('true')
    modal.querySelector<HTMLButtonElement>('[data-action="setup-start"]')?.click()
    expect(callbacks.start).toHaveBeenCalledWith('creator', 'ghost')
    modal.querySelector<HTMLButtonElement>('[data-action="ghost-personal"]')?.click()
    expect(callbacks.preferences).toHaveBeenCalledWith(expect.objectContaining({ raceMode: 'normal' }), 'personal')
  })
  it.each([['circuit', 'normal'], ['point-to-point', 'time-trial']] as const)(
    'starts the displayed fallback for a %s rematch without a matching ghost', (routeKind, mode) => {
      const preferences = { ...state.preferences, raceMode: 'ghost' as const }
      const initial = { ...state, currentTrack: { ...track, routeKind }, preferences,
        raceAgainSelection: { trackId: track.id, choices: preferences } }
      const callbacks = actions()
      const modal = createRaceSetupModal(initial, callbacks, null)
      expect(modal.querySelector<HTMLElement>('[data-action="mode-cycle"]')?.dataset.raceMode).toBe(mode)
      modal.querySelector<HTMLButtonElement>('[data-action="setup-start"]')?.click()
      expect(callbacks.start).toHaveBeenCalledWith(undefined, mode)
    },
  )
  it('offers and invokes the best ghost action when available', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [] }
    const raceBestGhost = vi.fn()
    const modal = createResultsModal(result, { retry() {}, home() {}, raceBestGhost })
    modal.querySelector<HTMLButtonElement>('[data-action="race-best-ghost"]')?.click()
    expect(raceBestGhost).toHaveBeenCalledOnce()
    expect(createResultsModal(result, { retry() {}, home() {} }).querySelector('[data-action="race-best-ghost"]')).toBeNull()
  })
  it('keeps retry and sharing the challenge time together after a completed run', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [], ghostTime: 62 }
    const shareChallengeResult = vi.fn()
    const retry = vi.fn()
    const actions = { retry, home() {}, shareChallengeResult }
    const modal = createResultsModal(result, actions)
    modal.querySelector<HTMLButtonElement>('.results-primary-actions [data-action="retry-race"]')?.click()
    modal.querySelector<HTMLButtonElement>('.results-primary-actions [data-action="share-challenge-result"]')?.click()
    expect(retry).toHaveBeenCalledOnce()
    expect(shareChallengeResult).toHaveBeenCalledOnce()
    for (const playerTime of [62, 62.01, 61.9998]) {
      expect(createResultsModal({ ...result, playerTime }, actions)
        .querySelector('[data-action="share-challenge-result"]')).toBeNull()
    }
    expect(createResultsModal({ ...result, outcome: 'water', playerTime: null }, actions)
      .querySelector('[data-action="share-challenge-result"]')).toBeNull()
  })
  it('offers a completed-run friend challenge without duplicating creator replies or unranked actions', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: true, standings: [], highScores: [] }
    const challengeFriend = vi.fn()
    const actions = { retry() {}, home() {}, challengeFriend }
    const render = (run: RaceResult, callbacks = actions) => createResultsModal(run, callbacks)
    render(result).querySelector<HTMLButtonElement>('[data-action="challenge-friend"]')?.click()
    expect(challengeFriend).toHaveBeenCalledOnce()
    expect(render({ ...result, outcome: 'water', playerTime: null }).querySelector('[data-action="challenge-friend"]')).toBeNull()
    expect(render({ ...result, mode: 'boost-practice' }).querySelector('[data-action="challenge-friend"]')).toBeNull()
    const reply = createResultsModal({ ...result, ghostTime: 62 }, { ...actions, shareChallengeResult: vi.fn() })
    expect(reply.querySelector('[data-action="challenge-friend"]')).toBeNull()
    expect(reply.querySelector('[data-action="share-challenge-result"]')).not.toBeNull()
  })
  it('keeps Home separate from change track and optional Garage', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: true, standings: [], highScores: [] }
    const garage = vi.fn()
    const home = vi.fn()
    const changeTrack = vi.fn()
    const actions = { retry() {}, home, garage, changeTrack }
    const modal = createResultsModal(result, actions)
    const back = modal.querySelector<HTMLButtonElement>('.result-options [data-action="change-track"]')
    expect(back?.closest('.result-sheet')?.hasAttribute('hidden')).toBe(true)
    modal.querySelector<HTMLButtonElement>('[data-action="result-options"]')?.click()
    expect(back?.closest('.result-sheet')?.hasAttribute('hidden')).toBe(false)
    expect(back?.textContent).toBe('Change track')
    back?.click()
    modal.querySelector<HTMLButtonElement>('[data-action="close-result-options"]')?.click()
    expect(changeTrack).toHaveBeenCalledOnce()
    modal.querySelector<HTMLButtonElement>('[data-action="results-garage"]')?.click()
    expect(garage).toHaveBeenCalledOnce()
    expect(home).not.toHaveBeenCalled()
    const homeButton = modal.querySelector<HTMLButtonElement>('.modal-header [data-action="results-home"]')
    expect(homeButton?.getAttribute('aria-label')).toBe('Home')
    homeButton?.click()
    expect(home).toHaveBeenCalledOnce()
    expect(changeTrack).toHaveBeenCalledOnce()
    const withoutGarage = createResultsModal(result, { retry() {}, home, changeTrack })
    expect(withoutGarage.querySelector('[data-action="results-garage"]')).toBeNull()
    expect(withoutGarage.querySelectorAll('[data-action="results-home"]')).toHaveLength(1)
    expect(withoutGarage.querySelector('.result-options [data-action="change-track"]')).not.toBeNull()
  })
  it('promotes exactly one available next action without hiding retry', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: true, standings: [], highScores: [] }
    const raceBestGhost = vi.fn()
    const shareChallengeResult = vi.fn()
    const callbacks = { retry() {}, home() {}, raceBestGhost, shareChallengeResult }
    const primary = (run: RaceResult, available = callbacks) => {
      const modal = createResultsModal(run, available)
      const buttons = modal.querySelectorAll<HTMLButtonElement>('.results-footer .button-primary')
      expect(buttons).toHaveLength(1)
      expect(modal.querySelectorAll('[data-action="retry-race"]')).toHaveLength(1)
      return buttons[0]?.dataset.action
    }
    expect(primary(result)).toBe('race-best-ghost')
    expect(primary({ ...result, ghostTime: 62 })).toBe('share-challenge-result')
    expect(primary({ ...result, ghostTime: 60 })).toBe('retry-race')
    expect(primary({ ...result, ghostTime: 61 })).toBe('retry-race')
    expect(primary({ ...result, outcome: 'water', playerTime: null })).toBe('retry-race')
    expect(primary({ ...result, mode: 'boost-practice' })).toBe('retry-race')
    const noGhost = createResultsModal(result, { retry() {}, home() {} })
    expect(noGhost.querySelector('.results-footer .button-primary')?.getAttribute('data-action')).toBe('retry-race')
  })
  it('promotes swap on victory and retry on defeat even with a new personal record', () => {
    const result: RaceResult = { mode: 'normal', outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: true, standings: [], highScores: [] }
    const select = vi.fn()
    const actions = { retry: vi.fn(), home: vi.fn(), raceBestGhost: vi.fn(), garage: vi.fn(),
      swap: { car: 'blue' as const, masteredCars: ['blue' as const], select } }
    const victory = createResultsModal(result, actions)
    expect(victory.querySelector('.results-footer .button-primary')?.getAttribute('data-action')).toBe('swap-car-and-retry')
    expect(victory.querySelector('[data-action="results-garage"]')?.textContent).toBe('TUNE CAR')
    victory.querySelector<HTMLButtonElement>('[data-action="swap-car-and-retry"]')?.click()
    expect(victory.querySelector('[data-action="car-blue"] .setup-mastery-indicator')).not.toBeNull()
    victory.querySelector<HTMLButtonElement>('[data-action="car-green"]')?.click()
    expect(select).toHaveBeenCalledWith('green')
    const defeat = createResultsModal({ ...result, playerPlace: 2 }, actions)
    expect(defeat.querySelector('.results-footer .button-primary')?.getAttribute('data-action')).toBe('retry-race')
    expect(defeat.querySelector('[data-action="swap-car-and-retry"]')).not.toBeNull()
  })

  it('states Boost Practice is unranked without showing record or ghost save prompts', () => {
    const result: RaceResult = { mode: 'boost-practice', outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [] }
    const modal = createResultsModal(result, { retry() {}, home() {}, exportRace: vi.fn() })
    expect(modal.querySelector('.results-finish-time strong')?.textContent).toBe('01:01.000')
    expect(modal.textContent).toContain('UNRANKED · BOOST ENABLED')
    expect(modal.textContent).toContain('NO RECORD OR GHOST SAVED')
    expect(modal.textContent).not.toContain('BEST GHOST SAVED')
    expect(modal.querySelector('.race-finish-medal')).toBeNull()
    expect(modal.querySelector('[data-action="race-diagnostics"]')).toBeNull()
  })
  it('compares the finish with the original ghost instead of awarding a solo-race medal', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: false,
      standings: [], highScores: [], ghostTime: 62.345, ghostSaved: true, savedGhostTime: 61 }
    const modal = createResultsModal(result, { retry() {}, home() {} })
    expect(modal.querySelector('.results-finish-time strong')?.textContent).toBe('01:01.000')
    expect(modal.textContent).toContain('GHOST BEATEN')
    expect(modal.textContent).toContain('BEST GHOST SAVED')
    expect(modal.querySelector('.race-finish-medal')).toBeNull()
    expect(createResultsModal({ ...result, playerTime: 63 }, { retry() {}, home() {} }).textContent)
      .toContain('GHOST WINS')
    expect(createResultsModal({ ...result, ghostSaved: false, ghostSaveFailed: true,
      savedGhostTime: 62.345 }, { retry() {}, home() {} }).textContent)
      .toContain('Replay could not be saved on this device.')
  })
  it('offers single-run modes and falls back from an unavailable ghost', () => {
    const openTrack = { ...track, routeKind: 'point-to-point' as const }
    const openState = { ...state, currentTrack: openTrack, preferences: { ...state.preferences, raceMode: 'ghost' as const } }
    const callbacks = actions()
    const modal = createRaceSetupModal(openState, callbacks, null)
    expect(modal.textContent).toContain('Single run')
    const mode = modal.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')
    expect(mode?.dataset.raceMode).toBe('time-trial')
    expect(mode?.dataset.availableModes).toBe('normal time-trial boost-practice')
    mode?.click()
    expect(callbacks.preferences).toHaveBeenCalledWith({ ...openState.preferences, raceMode: 'boost-practice' })
    const available = createRaceSetupModal(openState, callbacks, 62)
    expect(available.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')?.dataset.raceMode).toBe('ghost')
  })
  it('shows cumulative checkpoint and finish times in results', () => {
    const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
      playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [],
      routeKind: 'point-to-point', splits: [{ lap: 0, gate: 1, time: 15 }, { lap: 0, gate: 4, time: 61 }] }
    const modal = createResultsModal(result, { retry() {}, home() {} })
    document.body.append(modal)
    expect(modal.querySelectorAll('.results-splits-detail-row')).toHaveLength(0)
    modal.querySelector<HTMLButtonElement>('[data-action="open-race-splits"]')?.click()
    const rows = modal.querySelectorAll('.results-splits-detail-row')
    expect(rows).toHaveLength(2)
    expect(Array.from(rows.item(0)?.children ?? [], cell => cell.textContent)).toEqual(['CHECKPOINT 1', '00:15.000', '00:15.000'])
    expect(Array.from(rows.item(1)?.children ?? [], cell => cell.textContent)).toEqual(['FINISH', '00:46.000', '01:01.000'])
    modal.remove()
  })

})

it('requires a reaction and returns Home only after confirmed delivery', async () => {
  const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
    playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [], ghostTime: 62 }
  const action: import('@/ui/components/ghostChallengeReply').GhostReplyAction = {
    reaction: undefined, status: 'ready',
    async send() { this.status = 'sent' },
  }
  const send = vi.spyOn(action, 'send')
  const home = vi.fn()
  const actions = { retry() {}, home, friendChallenge: true, replyChallengeResult: action }
  const modal = createResultsModal(result, actions)
  expect(modal.querySelectorAll('[data-reaction]')).toHaveLength(8)
  expect(modal.querySelector('.modal-footer [data-action="retry-race"], .modal-footer [data-action="results-home"]')).toBeNull()
  const reply = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="share-challenge-result"]'))
  expect(reply.disabled).toBe(true)
  reply.click()
  expect(send).not.toHaveBeenCalled()
  expect(home).not.toHaveBeenCalled()
  const skull = requireFixture(modal.querySelector<HTMLButtonElement>('[data-reaction="skull"]'))
  skull.click()
  expect(action.reaction).toBe('skull')
  expect(reply.disabled).toBe(false)
  skull.click()
  expect(reply.disabled).toBe(true)
  skull.click()
  const lens = document.createElement('lg-panel')
  reply.append(lens)
  reply.click()
  await vi.waitFor(() => expect(modal.textContent).toContain('Winning ghost sent!'))
  expect(reply.contains(lens)).toBe(true)
  expect(modal.querySelector('[data-action="share-challenge-result"]')).toBeNull()
  expect(modal.querySelector('[data-action="retry-race"]')).toBeNull()
  expect(home).toHaveBeenCalledOnce()
  expect(modal.querySelector('[data-action="results-home"]')).not.toBeNull()
  expect(modal.querySelectorAll('[data-reaction]')).toHaveLength(0)
  expect(createResultsModal(result, actions).querySelector('[data-reaction]')).toBeNull()
  expect(send).toHaveBeenCalledOnce()
  expect(createResultsModal({ ...result, playerTime: 62 }, actions).querySelector('[data-reaction]')).toBeNull()
})

it('keeps the reaction step open on delivery failure and allows retry with the same reaction', async () => {
  const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
    playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [], ghostTime: 62 }
  const action: import('@/ui/components/ghostChallengeReply').GhostReplyAction = {
    reaction: undefined, status: 'ready',
    async send() { this.status = this.status === 'failed' ? 'sent' : 'failed' },
  }
  const modal = createResultsModal(result, { retry() {}, home() {}, replyChallengeResult: action })
  const reaction = requireFixture(modal.querySelector<HTMLButtonElement>('[data-reaction="smile"]'))
  const send = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="share-challenge-result"]'))
  reaction.click()
  send.click()
  await vi.waitFor(() => expect(send.textContent).toBe('RETRY SEND'))
  expect(reaction.disabled).toBe(true)
  expect(action.reaction).toBe('smile')
  expect(send.disabled).toBe(false)
  expect(modal.querySelector('.modal-footer [data-action="results-home"]')).toBeNull()
  send.click()
  await vi.waitFor(() => expect(modal.textContent).toContain('Winning ghost sent!'))
})

it.each([62, 63])('offers only retry and Home after a tied or lost friend challenge (%s)', playerTime => {
  const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
    playerPlace: 2, playerTime, newRecord: false, standings: [], highScores: [], ghostTime: 62 }
  const retry = vi.fn(), home = vi.fn()
  const modal = createResultsModal(result, { friendChallenge: true, retry, home,
    garage: vi.fn(), raceBestGhost: vi.fn(), challengeFriend: vi.fn(), changeTrack: vi.fn() })
  const buttons = Array.from(modal.querySelectorAll<HTMLButtonElement>('button'))
  expect(buttons.map(button => button.dataset.action)).toEqual(['retry-race', 'results-home'])
  expect(modal.textContent).toContain(playerTime === 62 ? 'Target time matched' : '00:01.000 behind')
  buttons[0]?.click()
  buttons[1]?.click()
  expect(retry).toHaveBeenCalledOnce()
  expect(home).toHaveBeenCalledOnce()
})

it('shows read-only friend challenge settings and keeps garage and start available', () => {
  const challenged = { ...track, inboxChallengeOrigin: { id: 'message', owner: 'friend' },
    creatorChallenge: { car: 'red' as const, laps: 3 as const, time: 61.25, frames: [],
      conditions: { difficulty: 'hard' as const, lighting: 'night' as const, weather: 'snowstorm' as const } } }
  const callbacks = { ...actions(), weather: vi.fn(), garage: vi.fn(), showGhost: vi.fn() }
  const modal = createRaceSetupModal({ ...state, currentTrack: challenged }, callbacks)
  expect(modal.querySelector('.selected-car-name')?.textContent).toBe('Muscle car')
  modal.querySelector<HTMLButtonElement>('[data-action="toggle-show-ghost"]')?.click()
  expect(callbacks.showGhost).toHaveBeenCalledExactlyOnceWith(false)
  expect(modal.textContent).toContain('Locked race settings')
  expect(modal.textContent).toContain('3 laps')
  expect(modal.textContent).toContain('Snowstorm')
  expect(modal.textContent).toContain('Night')
  expect(modal.querySelector('.car-picker, [data-action="mode-cycle"], [data-action="laps-increase"], [data-action="weather-toggle"], [data-action="lighting-toggle"]')).toBeNull()
  modal.querySelector<HTMLButtonElement>('[data-action="setup-garage"]')?.click()
  modal.querySelector<HTMLButtonElement>('[data-action="setup-start"]')?.click()
  expect(callbacks.garage).toHaveBeenCalledOnce()
  expect(callbacks.start).toHaveBeenCalledOnce()
  expect(callbacks.preferences).not.toHaveBeenCalled()
})

it('renders older friend ghosts exactly like challenges with explicit default conditions', () => {
  const ghost = { car: 'red' as const, laps: 3 as const, time: 61.25, frames: [] }
  const challenged = { ...track, inboxChallengeOrigin: { id: 'message', owner: 'friend' }, creatorChallenge: ghost }
  const explicit = { ...challenged, creatorChallenge: { ...ghost,
    conditions: { difficulty: 'normal' as const, lighting: 'day' as const, weather: 'clear' as const } } }
  const legacyModal = createRaceSetupModal({ ...state, currentTrack: challenged }, actions())
  const explicitModal = createRaceSetupModal({ ...state, currentTrack: explicit }, actions())
  expect(legacyModal.textContent).toBe(explicitModal.textContent)
  expect(legacyModal.textContent).toContain('Clear')
  expect(legacyModal.textContent).toContain('Day')
  expect(legacyModal.textContent).not.toMatch(/older|legacy|unavailable/i)
})

it('labels an owner skin test drive and explains that no progression is saved', () => {
  const result: RaceResult = { outcome: 'finished', trackId: track.id, trackName: track.name,
    playerPlace: 1, playerTime: 61, newRecord: false, standings: [], highScores: [], practiceOnly: true }
  const retry = vi.fn(), home = vi.fn()
  const modal = createResultsModal(result, { skinTrial: true, retry, home })
  expect(modal.textContent).toContain('TEST DRIVE · COMPLETE')
  expect(modal.textContent).toContain('No record, ghost or reward saved')
  modal.querySelector<HTMLButtonElement>('[data-action="retry-race"]')?.click()
  expect(retry).toHaveBeenCalledOnce()
  expect(modal.querySelector('[data-action="results-submit-ranked"]')).toBeNull()
})

it('updates Show ghost in place without changing car, opponent or race mode', () => {
  const callbacks = { ...actions(), showGhost: vi.fn() }
  const ghost = { ...state, preferences: { ...state.preferences, raceMode: 'ghost' as const } }
  const modal = createRaceSetupModal(ghost, callbacks, 61.25)
  const toggle = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="toggle-show-ghost"]'))
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  toggle.prepend(document.createElement('lg-panel'))
  toggle.click()
  expect(callbacks.showGhost).toHaveBeenCalledExactlyOnceWith(false)
  const hidden = { ...ghost, preferences: { ...ghost.preferences, showGhost: false } }
  createRaceSetupModal(hidden, callbacks, 61.25, { existing: modal })
  expect(toggle.textContent).toBe('OFF')
  expect(toggle.querySelector('lg-panel')).toBeTruthy()
  expect(toggle.closest('.prep-ghost')?.hasAttribute('hidden')).toBe(false)
  expect(modal.querySelector<HTMLButtonElement>('[data-action="mode-cycle"]')?.dataset.raceMode).toBe('ghost')
  expect(modal.textContent).not.toContain('Personal best · 01:01.250')
  toggle.click()
  expect(callbacks.showGhost).toHaveBeenLastCalledWith(true)
  expect(callbacks.preferences).not.toHaveBeenCalled()
  createRaceSetupModal(state, callbacks, null, { existing: modal })
  expect(toggle.closest('.prep-ghost')?.hasAttribute('hidden')).toBe(true)
})
