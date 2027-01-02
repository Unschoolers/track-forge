import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { NearbyReactions } from '@/application/multiplayer/nearbyReactions'
import { NearbyRace, type NearbyTransport } from '@/application/multiplayer/nearbyRace'
import type { RaceResult } from '@/application/race/raceSession'
import type { NearbyConnectionModes } from '@/infrastructure/multiplayer/selectNearbyConnection'
import { asTrackId } from '@/domain/model'
import { DEFAULT_PLAYER_BUILDS, transferPlayerStatPoint } from '@/domain/race/playerStatAllocation'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import {
  captureNearbyLobbyViewState, createNearbyLeaveConfirmation, createNearbyRaceModal, createNearbyRaceResults,
  restoreNearbyLobbyDiagnostics,
} from '@/ui/modals/nearbyRaceModal'
import { nearbyTrack } from '../fixtures/nearbyRace'

const transport: NearbyTransport = {
  subscribe: () => () => undefined,
  host: async () => undefined,
  scan: async () => undefined,
  connect: async () => undefined,
  respond: async () => undefined,
  lock: async () => undefined,
  send: async () => undefined,
  stop: async () => undefined,
}

const result: RaceResult = {
  outcome: 'finished', trackId: asTrackId('nearby-results'),
  trackName: 'Figure eight', playerPlace: 1, playerTime: 41.5,
  newRecord: false, standings: [], highScores: [], mode: 'nearby',
}

function nearbyActions(overrides: Partial<Parameters<typeof createNearbyRaceModal>[1]> = {}) {
  return {
    close: vi.fn(), chooseTrack: vi.fn(), configureCup: vi.fn(), scan: vi.fn(),
    saveTrack: vi.fn(), declineTrack: vi.fn(), connectByIp: vi.fn(),
    downloadDiagnostics: vi.fn(async () => true),
    ...overrides,
  }
}

function resultActions(overrides: Partial<Parameters<typeof createNearbyRaceResults>[2]> = {}) {
  return { race: vi.fn(), selectTrack: vi.fn(), leave: vi.fn(), downloadDiagnostics: vi.fn(async () => true), ...overrides }
}

function lobbyRace(overrides: Partial<ReturnType<NearbyRace['snapshot']>>) {
  const race = new NearbyRace(transport, () => true)
  onTestFinished(() => race.destroy())
  vi.spyOn(race, 'snapshot').mockReturnValue({
    ...race.snapshot(), phase: 'lobby', role: 'host', localCar: 'red', ...overrides,
  })
  return race
}

describe('Nearby sharing and rematch controls', () => {
  it('shows both times to everyone and lets the host choose them independently before opening the lobby', async () => {
    const host = new NearbyRace(transport, () => true)
    onTestFinished(() => host.destroy())
    host.hostParty('hide', 'blue')
    await vi.waitFor(() => expect(host.snapshot().phase).toBe('hosting'))
    const modal = createNearbyRaceModal(host, nearbyActions())
    const buttons = modal.querySelectorAll<HTMLButtonElement>('[data-action^="nearby-hide-time-"]')
    expect(Array.from(buttons, button => button.textContent)).toEqual(['30s', '60s', '90s', '120s'])
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true')
    const hunt = modal.querySelectorAll<HTMLButtonElement>('[data-action^="nearby-hunt-time-"]')
    expect(Array.from(hunt, button => button.textContent)).toEqual(['Auto', '30s', '60s', '90s', '120s'])
    expect(hunt[0]?.getAttribute('aria-pressed')).toBe('true')
    expect(host.setHideSeconds(61)).toBe(false)
    requireFixture(hunt[4]).click()
    requireFixture(buttons[2]).click()
    const party = requireFixture(host.snapshot().party)
    expect(party).toMatchObject({ hideSeconds: 90, huntSeconds: 120 })
    const guest = lobbyRace({ role: 'guest', party })
    const view = createNearbyRaceModal(guest, nearbyActions())
    expect(view.textContent).toContain('90s to hide · 120s to seek')
    expect(view.querySelector('.nearby-party-times')).toBeNull()
    expect(view.querySelector('[data-action^="nearby-hide-time-"]')).toBeNull()
    expect(guest.setHideSeconds(30)).toBe(false)
  })

  it('separates the two roles from scoring and keeps an open guide during lobby updates', () => {
    const party = { mode: 'hide', seed: 1, players: 2, hideSeconds: 60 } as const
    const host = lobbyRace({ phase: 'hosting', room: 'Room 3058', players: 1, party })
    const modal = createNearbyRaceModal(host, nearbyActions())
    expect(modal.querySelector('.modal-header')?.textContent).toContain('Room 3058 · 1/8 players')
    const roles = modal.querySelectorAll('.hide-roles p')
    expect(roles[0]?.textContent).toContain('Paint your car')
    expect(roles[0]?.textContent).toContain('Honk to lure seekers')
    expect(roles[1]?.textContent).toContain('Tap a hider’s car or stay on top of it for one second')
    const points = requireFixture(modal.querySelector<HTMLDetailsElement>('.hide-guide details'))
    expect(points.open).toBe(false)
    expect(points.querySelector('summary')?.textContent).toBe('How to score')
    expect(Array.from(points.querySelectorAll('dd'), item => item.textContent)).toEqual(['1–2 per second', '15', '20'])

    const guest = lobbyRace({ role: 'guest', party })
    const lobby = createNearbyRaceModal(guest, nearbyActions())
    const guide = requireFixture(lobby.querySelector<HTMLDetailsElement>('.hide-guide details'))
    expect(guide.querySelector('summary')?.textContent).toBe('How to play')
    guide.open = true
    const updated = createNearbyRaceModal(guest, nearbyActions())
    restoreNearbyLobbyDiagnostics(updated, captureNearbyLobbyViewState(lobby))
    expect(updated.querySelector<HTMLDetailsElement>('.hide-guide details')?.open).toBe(true)
  })

  it('lets the host set the Hot Potato round and fuse and shows both to guests', async () => {
    const host = new NearbyRace(transport, () => true)
    onTestFinished(() => host.destroy())
    host.hostParty('potato', 'blue')
    await vi.waitFor(() => expect(host.snapshot().phase).toBe('hosting'))
    const modal = createNearbyRaceModal(host, nearbyActions())
    expect(modal.querySelector('[data-action^="nearby-hide-time-"]')).toBeNull()
    expect(modal.textContent).toContain('pass the bomb')
    const fuses = modal.querySelectorAll<HTMLButtonElement>('[data-action^="nearby-fuse-"]')
    expect(Array.from(fuses, button => button.textContent)).toEqual(['8–13s', '14–20s', '21–30s'])
    expect(fuses[1]?.getAttribute('aria-pressed')).toBe('true')
    requireFixture(fuses[2]).click()
    requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="nearby-round-time-120"]')).click()
    const party = requireFixture(host.snapshot().party)
    expect(party).toMatchObject({ roundSeconds: 120, fuseRange: 'long' })
    const view = createNearbyRaceModal(lobbyRace({ role: 'guest', party }), nearbyActions())
    expect(view.textContent).toContain('120s round · 21–30s fuse')
    expect(view.querySelector('.nearby-party-times')).toBeNull()
  })

  it('lets the host configure a rematch before starting it', () => {
    const setLaps = vi.fn()
    const setWeather = vi.fn()
    const start = vi.fn()
    const nearby = {
      snapshot: () => ({ phase: 'racing', role: 'host', purpose: 'race', track: 'Figure eight',
        laps: 3, configurableLaps: 3, lighting: 'day', weather: 'clear', hostCar: null,
        canRematch: true, error: null }),
      setLaps, setWeather, start,
    } as unknown as NearbyRace
    const modal = createNearbyRaceModal(nearby, nearbyActions())

    expect(modal.querySelector('[aria-label="Host race settings"]')).not.toBeNull()
    expect(modal.querySelector('[data-action="nearby-start"]')).not.toBeNull()
    expect(setLaps).not.toHaveBeenCalled()
    expect(setWeather).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()

    modal.querySelector<HTMLButtonElement>('[data-action="nearby-laps-increase"]')?.click()
    modal.querySelector<HTMLButtonElement>('[data-action="nearby-weather-snowstorm"]')?.click()
    expect(setLaps).toHaveBeenCalledWith(4)
    expect(setWeather).toHaveBeenCalledWith('snowstorm')
    expect(start).not.toHaveBeenCalled()

    modal.querySelector<HTMLButtonElement>('[data-action="nearby-start"]')?.click()
    expect(start).toHaveBeenCalledOnce()
  })

  it.each(['host', 'guest'] as const)('makes staying the safe default for a %s leaving the lobby', role => {
    const actions = { stay: vi.fn(), leave: vi.fn() }
    const confirmation = createNearbyLeaveConfirmation(role, actions)
    expect(confirmation.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Leave room?')
    expect(confirmation.textContent).toContain(role === 'host' ? 'close the room for everyone' : 'disconnect from the room')
    const stay = confirmation.querySelector<HTMLButtonElement>('[data-action="nearby-stay"]')
    const leave = confirmation.querySelector<HTMLButtonElement>('[data-action="nearby-confirm-leave"]')
    expect(stay?.classList.contains('button-primary')).toBe(true)
    expect(leave?.classList.contains('button-danger')).toBe(true)
    stay?.click()
    confirmation.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
    expect(actions.stay).toHaveBeenCalledTimes(2)
    expect(actions.leave).not.toHaveBeenCalled()
    leave?.click()
    expect(actions.leave).toHaveBeenCalledOnce()
  })

  it('shows car specifications, diagnostics and explicit consent in the race lobby', async () => {
    const selectLobbyCar = vi.fn()
    const setLobbyReady = vi.fn()
    const downloadDiagnostics = vi.fn(async () => true)
    const nearby = {
      snapshot: () => ({ phase: 'lobby', role: 'host', purpose: 'race', track: 'Figure eight', laps: 2,
        localCar: 'red', localReady: false, unlockPending: false, error: null,
        lobbyPlayers: [{ slot: 0, car: 'red', name: 'Host', accepted: false, choice: 0 },
          { slot: 1, car: 'green', name: 'Guest', accepted: true, choice: 1 }] }),
      localSlot: () => 0, selectLobbyCar, setLobbyReady,
    } as unknown as NearbyRace
    const modal = createNearbyRaceModal(nearby, nearbyActions({ downloadDiagnostics }))
    const details = modal.querySelector<HTMLDetailsElement>('.nearby-lobby-diagnostics')
    expect(details?.open).toBe(false)
    expect(details?.querySelector('summary')?.textContent).toBe('Diagnostics')
    requireFixture(details).open = true
    details?.querySelector<HTMLButtonElement>('[data-action="nearby-download-diagnostics"]')?.click()
    expect(downloadDiagnostics).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(details?.textContent).toContain('Diagnostic report saved.'))
    expect(modal.textContent).toContain('1/2 READY')
    expect(modal.querySelector('.car-summary')).toBeNull()
    const tuning = modal.querySelectorAll<HTMLElement>('[data-car="red"] .car-tuning-stat')
    expect([...tuning].map(stat => stat.dataset.attribute)).toEqual(['speed', 'acceleration', 'handling', 'braking', 'offroad'])
    expect(modal.querySelectorAll('.car-choice-tuning')).toHaveLength(4)
    modal.querySelector<HTMLButtonElement>('[data-action="car-green"]')?.click()
    expect(selectLobbyCar).toHaveBeenCalledWith('green')
    modal.querySelector<HTMLButtonElement>('[data-action="nearby-ready"]')?.click()
    expect(setLobbyReady).toHaveBeenCalledWith(true)
  })

  it('shows the four saved Drift attributes in each lobby car meter', () => {
    const nearby = lobbyRace({ drift: { seconds: 45, laps: 2 } })
    const modal = createNearbyRaceModal(nearby, nearbyActions(), undefined, undefined, {
      preferences: { driftBuilds: { ...DEFAULT_DRIFT_BUILDS,
        red: { steering: 7, rearGrip: 3, power: 6, braking: 4 } } },
    })
    const tuning = [...modal.querySelectorAll<HTMLElement>('[data-car="red"] .car-tuning-stat')]
    expect(tuning.map(stat => [stat.dataset.attribute, Number(stat.dataset.points)])).toEqual([
      ['steering', 7], ['rearGrip', 3], ['power', 6], ['braking', 4],
    ])
  })

  it.each([
    { role: 'host', localReady: true, readyPending: false, unlockPending: false, status: 'ready', label: 'CANCEL READY', disabled: false },
    { role: 'guest', localReady: true, readyPending: true, unlockPending: false, status: 'confirming', label: 'CANCEL READY', disabled: false },
    { role: 'guest', localReady: false, readyPending: false, unlockPending: true, status: 'updating', label: 'UPDATING…', disabled: true },
  ] as const)('distinguishes $status and keeps locked cars immutable', state => {
    const localSlot = state.role === 'host' ? 0 : 1
    const setLobbyReady = vi.fn()
    const selectLobbyCar = vi.fn()
    const nearby = {
      snapshot: () => ({
        phase: 'lobby', purpose: 'race', track: 'Figure eight', lighting: 'night', laps: 2,
        localCar: 'red', ...state,
        lobbyPlayers: Array.from({ length: 8 }, (_, slot) => ({
          slot, car: slot === 7 ? null : slot === localSlot ? 'red' : 'green',
          name: `Racer ${slot}`, accepted: slot !== 7, choice: 1,
        })),
      }),
      localSlot: () => localSlot, selectLobbyCar, setLobbyReady,
    } as unknown as NearbyRace
    const modal = createNearbyRaceModal(nearby, nearbyActions())
    expect(modal.classList.contains('nearby-lobby-modal')).toBe(true)
    expect(modal.querySelector('.race-preparation-meta')?.textContent).toContain('2 laps · Night race')
    expect(modal.querySelectorAll('.nearby-lobby-player')).toHaveLength(8)
    expect(modal.querySelector('.nearby-lobby-player.player')?.getAttribute('data-status')).toBe(state.status)
    expect(modal.querySelector('.nearby-lobby-count')?.textContent).toBe(state.status === 'ready' ? '7/8 READY' : '6/8 READY')
    expect(modal.querySelector('.nearby-lobby-count')?.getAttribute('data-pending')).toBe(String(state.readyPending || state.unlockPending))
    expect(modal.querySelector('[data-slot="7"]')?.getAttribute('data-status')).toBe('loading')
    expect(modal.querySelectorAll('.race-preparation-picker .car-choice:disabled')).toHaveLength(4)
    expect(modal.querySelector('.nearby-lobby-feedback')?.getAttribute('data-ready')).toBe(String(state.status === 'ready'))
    const ready = modal.querySelector<HTMLButtonElement>('[data-action="nearby-ready"]')
    expect(ready?.textContent).toBe(state.label)
    expect(ready?.disabled).toBe(state.disabled)
    modal.querySelector<HTMLButtonElement>('[data-action="car-green"]')?.click()
    expect(selectLobbyCar).not.toHaveBeenCalled()
    ready?.click()
    if (state.disabled) expect(setLobbyReady).not.toHaveBeenCalled()
    else expect(setLobbyReady).toHaveBeenCalledWith(false)
  })

  it('shows host-selectable Day/Night choices for normal races and Cups', async () => {
    const nearby = new NearbyRace(transport, () => true)
    const actions = nearbyActions()
    try {
      nearby.host({ track: nearbyTrack, car: 'blue', laps: 2, lighting: 'day' })
      await vi.waitFor(() => expect(nearby.snapshot().phase).toBe('hosting'))
      const modal = createNearbyRaceModal(nearby, actions)
      const day = modal.querySelector<HTMLButtonElement>('[data-action="nearby-lighting-day"]')
      const night = modal.querySelector<HTMLButtonElement>('[data-action="nearby-lighting-night"]')
      expect(day?.getAttribute('aria-pressed')).toBe('true')
      expect(night?.getAttribute('aria-pressed')).toBe('false')
      night?.click()
      expect(nearby.snapshot().lighting).toBe('night')
      modal.querySelector<HTMLButtonElement>('[data-action="nearby-weather-snowstorm"]')?.click()
      modal.querySelector<HTMLButtonElement>('[data-action="nearby-cars-host"]')?.click()
      modal.querySelector<HTMLButtonElement>('[data-action="nearby-laps-increase"]')?.click()
      expect(nearby.snapshot()).toMatchObject({ weather: 'snowstorm', hostCar: 'blue', laps: 3 })
      nearby.close()
      nearby.hostCup([nearbyTrack, nearbyTrack], 'blue', 2)
      await vi.waitFor(() => expect(nearby.snapshot().phase).toBe('hosting'))
      const cup = createNearbyRaceModal(nearby, actions)
      expect(cup.textContent).toContain('CUP LIGHTING')
      cup.querySelector<HTMLButtonElement>('[data-action="nearby-lighting-night"]')?.click()
      expect(nearby.snapshot().lighting).toBe('night')
    } finally {
      nearby.destroy()
    }
  })

  it('keeps Multiplayer focused on racing and preserves host and join actions', () => {
    const nearby = new NearbyRace(transport, () => true)
    const chooseTrack = vi.fn()
    const configureCup = vi.fn()
    const scan = vi.fn()
    try {
      const modal = createNearbyRaceModal(nearby, nearbyActions({ chooseTrack, configureCup, scan }))
      expect(modal.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Multiplayer')
      expect(modal.querySelector('[data-action="nearby-download-diagnostics"], .car-picker, .car-stats, [data-action^="nearby-topper-"]')).toBeNull()
      expect(modal.textContent).not.toContain('Your topper')
      expect(modal.querySelector('[data-action="nearby-back"]')).not.toBeNull()
      const groups = [...modal.querySelectorAll('.nearby-entry-section')]
      expect(groups.map(group => group.getAttribute('aria-label'))).toEqual(['Race'])
      expect(groups.map(group => group.getAttribute('data-ui-surface'))).toEqual(['dense'])
      expect(groups.map(group => [...group.querySelectorAll('button')].map(control => control.dataset.action))).toEqual([
        ['nearby-choose-track', 'nearby-scan', 'nearby-host-cup'],
      ])
      const host = modal.querySelector<HTMLButtonElement>('[data-action="nearby-choose-track"]')
      expect(host?.textContent).toBe('HOST RACE')
      expect(host?.classList.contains('button-primary')).toBe(true)
      expect(modal.querySelector('[data-action="nearby-scan"]')?.textContent).toBe('JOIN RACE')
      host?.click()
      expect(chooseTrack).toHaveBeenCalledOnce()
      modal.querySelector<HTMLButtonElement>('[data-action="nearby-host-cup"]')?.click()
      expect(configureCup).toHaveBeenCalledOnce()
      modal.querySelector<HTMLButtonElement>('[data-action="nearby-scan"]')?.click()
      expect(scan).toHaveBeenCalledOnce()
      expect(modal.querySelector('[data-action="nearby-receive-track"], [data-action="nearby-market"]')).toBeNull()
    } finally {
      nearby.destroy()
    }
  })

  it('shows the active transport after the race entry actions and updates its selection', () => {
    const nearby = new NearbyRace(transport, () => true)
    let selected: 'android' | 'lan' = 'android'
    const connections: NearbyConnectionModes = {
      choices: [
        { mode: 'android', label: 'ANDROID NEARBY', description: 'Nearby devices · Bluetooth / Wi-Fi Direct' },
        { mode: 'lan', label: 'LOCAL WI-FI', description: 'Windows + Android · Same Wi-Fi / LAN' },
      ],
      current: () => selected,
      choose: mode => { selected = mode; return true },
      hostAddress: () => null,
    }
    const modal = createNearbyRaceModal(nearby, nearbyActions(), connections)

    const actions = [...modal.querySelectorAll<HTMLButtonElement>('.nearby-entry-section > button, .nearby-entry-host-actions button')]
    expect(actions.map(button => button.textContent)).toEqual(['HOST RACE', 'JOIN RACE', 'HOST CUP'])
    expect(modal.querySelector('.nearby-entry-connection .setup-label')?.textContent).toBe('Transport')
    const status = modal.querySelector('.nearby-entry-connection [role="status"]')
    expect(status?.textContent).toContain('Active transport: Android Nearby')
    expect(modal.querySelector('[data-mode="android"]')?.getAttribute('aria-pressed')).toBe('true')
    modal.querySelector<HTMLButtonElement>('[data-mode="lan"]')?.click()
    expect(status?.textContent).toContain('Active transport: Local Wi-Fi')
    expect(modal.querySelector('[data-mode="lan"]')?.getAttribute('aria-pressed')).toBe('true')
    nearby.destroy()
  })

  it('renders each peer name with its car and falls back only for unnamed racers', () => {
    const nearby = {
      reactions: new NearbyReactions({
        state: () => ({ phase: 'racing', role: 'guest', slot: 1, round: 0 }),
        finished: () => true, endpoints: () => ['host'], now: () => 0, send: () => undefined,
      }),
      snapshot: () => ({ role: 'guest', canRematch: false, error: null }),
      standings: () => [
        { slot: 0, car: 'blue', identity: { icon: 'star', color: 'cyan' }, name: 'JulienQC', local: false, time: 40, left: false },
        { slot: 1, car: 'red', identity: { icon: 'crown', color: 'gold' }, name: 'Émile', local: true, time: 41, left: false },
        { slot: 2, car: 'green', identity: { icon: 'bolt', color: 'pink' }, local: false, time: null, left: true },
      ],
      subscribe: () => () => undefined,
    } as unknown as NearbyRace
    const view = createNearbyRaceResults(nearby, result, resultActions())
    const tiles = [...view.element.querySelectorAll('.nearby-player-tile')]
    expect(tiles).toHaveLength(3)
    expect(tiles.map(tile => tile.querySelector('.nearby-scoreboard-name')?.textContent)).toEqual([
      '1. JulienQC', '2. Émile (You)', 'Player 3',
    ])
    expect(tiles.map(tile => tile.querySelector('.nearby-player-car')?.textContent)).toEqual(['Sport coupe', 'Muscle car', 'Rally hatch'])
    expect(tiles[2]?.querySelector('.nearby-player-time')?.textContent).toBe('LEFT')
    const rivalMarker = tiles[2]?.querySelector<HTMLElement>('.topper-marker')
    expect(rivalMarker?.style.backgroundImage).toContain('atlas')
    expect(rivalMarker?.getAttribute('aria-hidden')).toBe('true')
    view.cleanup()
  })

  it('gives the host race/select track/leave, but guests only leave', async () => {
    const host = new NearbyRace(transport, () => true)
    const guest = new NearbyRace(transport, () => true)
    try {
      host.host({ track: nearbyTrack, car: 'blue', laps: 2, lighting: 'day' })
      await vi.waitFor(() => expect(host.snapshot().phase).toBe('hosting'))
      guest.scan('red')
      const leaveHost = vi.fn()
      const hostActions = resultActions({ leave: leaveHost })
      const hostResults = createNearbyRaceResults(host, result, hostActions)
      const raceButton = hostResults.element.querySelector<HTMLButtonElement>('[data-action="nearby-race-again"]')
      expect(raceButton?.textContent).toBe('NEXT RACE')
      expect(raceButton?.disabled).toBe(true)
      expect(hostResults.element.querySelector('[data-action="nearby-next-track"]')).not.toBeNull()
      hostResults.element.querySelector<HTMLButtonElement>('[data-action="nearby-leave-room"]')?.click()
      expect(leaveHost).toHaveBeenCalledOnce()

      const guestResults = createNearbyRaceResults(guest, result, resultActions())
      expect(guestResults.element.querySelector('[data-action="nearby-race-again"]')).toBeNull()
      expect(guestResults.element.querySelector('[data-action="nearby-next-track"]')).toBeNull()
      expect(guestResults.element.querySelector('[data-action="nearby-leave-room"]')).not.toBeNull()
      hostResults.cleanup()
      guestResults.cleanup()
    } finally {
      host.destroy()
      guest.destroy()
    }
  })
})

describe('multiplayer Garage access', () => {
  it('opens Garage from the idle menu without forwarding the tap as a tab', () => {
    const garage = vi.fn()
    const modal = createNearbyRaceModal(lobbyRace({ phase: 'idle' }), nearbyActions({ garage }))
    requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="nearby-garage"]')).click()
    expect(garage).toHaveBeenCalledExactlyOnceWith()
  })

  it.each([
    { localReady: false, readyPending: false, unlockPending: false, disabled: false },
    { localReady: true, readyPending: false, unlockPending: false, disabled: true },
    { localReady: true, readyPending: true, unlockPending: false, disabled: true },
    { localReady: false, readyPending: false, unlockPending: true, disabled: true },
  ])('gates both lobby actions during ready transitions ($localReady, $readyPending, $unlockPending)', state => {
    const garage = vi.fn<(tab?: 'paint') => void>()
    const modal = createNearbyRaceModal(lobbyRace(state), nearbyActions({ garage }))
    const tune = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="nearby-garage"]'))
    const appearance = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="nearby-appearance"]'))
    expect(tune.disabled).toBe(state.disabled)
    expect(appearance.disabled).toBe(state.disabled)
    tune.click()
    appearance.click()
    expect(garage.mock.calls).toEqual(state.disabled ? [] : [[], ['paint']])
  })

  it.each([true, false])('offers appearance and displays the applicable tuning for a stock Cup (%s)', stock => {
    const garage = vi.fn()
    const cup = stock ? { index: 0, total: 2, finished: false, standings: [], nextTrack: null } : null
    const red = transferPlayerStatPoint(DEFAULT_PLAYER_BUILDS.red, 'speed', 'handling')
    const panel = createNearbyRaceModal(lobbyRace({ cup }), nearbyActions({ garage }), undefined, undefined, {
      preferences: { playerBuilds: { ...DEFAULT_PLAYER_BUILDS, red } },
    })
    expect(panel.querySelector('[data-action="nearby-garage"]') === null).toBe(stock)
    const speed = requireFixture(panel.querySelector<HTMLElement>('[data-car="red"] [data-attribute="speed"]'))
    expect(Number(speed.dataset.points)).toBe(stock ? DEFAULT_PLAYER_BUILDS.red.speed : red.speed)
    requireFixture(panel.querySelector<HTMLButtonElement>('[data-action="nearby-appearance"]')).click()
    expect(garage).toHaveBeenCalledWith('paint')
  })

  it('locks only car choices when matching the host car before Ready', () => {
    const nearby = lobbyRace({ role: 'guest', hostCar: 'red' })
    const modal = createNearbyRaceModal(nearby, nearbyActions({ garage: vi.fn() }))
    expect(modal.querySelectorAll('.race-preparation-picker .car-choice:disabled')).toHaveLength(4)
    expect(modal.querySelectorAll('.setup-car-actions button:enabled')).toHaveLength(2)
  })
})
