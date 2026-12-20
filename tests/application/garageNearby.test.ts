import { describe, expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { AppNavigation } from '@/application/appNavigation'
import { NearbyGameCoordinator } from '@/application/multiplayer/nearbyGameCoordinator'
import { GarageFlow } from '@/application/race/garageFlow'

function garageFor(phase: string, flags: Partial<Record<'localReady' | 'readyPending' | 'unlockPending', boolean>> = {}, overlay: unknown = { type: 'nearby' }) {
  const state = { mode: 'home', overlay, preferences: { car: 'blue' }, notice: null } as unknown as AppSnapshot
  const update = vi.fn()
  const refreshCloudGameplay = vi.fn()
  const dependencies = {
    snapshot: () => state, update, cloud: { refreshCloudGameplay },
    nearby: { snapshot: () => ({ phase, localCar: 'green', localReady: false, readyPending: false, unlockPending: false, ...flags }) },
  } as unknown as ConstructorParameters<typeof GarageFlow>[0]
  return { flow: new GarageFlow(dependencies), update, refreshCloudGameplay }
}

describe('multiplayer garage navigation', () => {
  it.each([['idle', 'blue'], ['lobby', 'green']] as const)('opens from %s with the relevant car', (phase, car) => {
    const { flow, update, refreshCloudGameplay } = garageFor(phase)
    flow.dispatch({ type: 'open-garage', returnTo: 'nearby' })
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ overlay: { type: 'garage', returnTo: 'nearby', car } }))
    expect(refreshCloudGameplay).toHaveBeenCalledOnce()
  })

  it.each([{ localReady: true }, { readyPending: true }, { unlockPending: true }])(
    'keeps the lobby in place while readiness is locked or pending', flags => {
      const { flow, update } = garageFor('lobby', flags)
      flow.dispatch({ type: 'open-garage', returnTo: 'nearby' })
      expect(update).not.toHaveBeenCalled()
    },
  )

  it('does not open during a transfer or leave confirmation', () => {
    for (const overlay of [{ type: 'nearby', shareReturnTo: { type: 'none' } }, { type: 'nearby', confirmLeave: true }]) {
      const { flow, update } = garageFor('idle', {}, overlay)
      flow.dispatch({ type: 'open-garage', returnTo: 'nearby' })
      expect(update).not.toHaveBeenCalled()
    }
    const { flow, update } = garageFor('staging')
    flow.dispatch({ type: 'open-garage', returnTo: 'nearby' })
    expect(update).not.toHaveBeenCalled()
  })
})

it('returns from Garage to the existing multiplayer lobby', () => {
  const state = { mode: 'home', overlay: { type: 'garage', returnTo: 'nearby' }, preferences: { car: 'blue' } } as unknown as AppSnapshot
  const update = vi.fn()
  const navigation = new AppNavigation({ snapshot: () => state, update } as unknown as ConstructorParameters<typeof AppNavigation>[0])
  navigation.dispatch({ type: 'close-overlay' })
  expect(update).toHaveBeenCalledWith({ ...state, overlay: { type: 'nearby' }, notice: null })
})

it('starts the race if a synchronized start arrives while multiplayer Garage is open', () => {
  const state = { mode: 'home', overlay: { type: 'garage', returnTo: 'nearby' }, currentTrack: null,
    preferences: { difficulty: 'normal' } } as unknown as AppSnapshot
  const start = vi.fn()
  const update = vi.fn()
  let onStart: ((event: unknown) => void) | undefined
  const nearby = {
    setIdentity: vi.fn(), setDisplayName: vi.fn(),
    onStart: (callback: (event: unknown) => void) => { onStart = callback; return () => undefined },
    onCountdown: () => () => undefined, subscribe: () => () => undefined,
  }
  const coordinator = new NearbyGameCoordinator({ snapshot: () => state, update, nearby,
    raceSession: { start } } as unknown as ConstructorParameters<typeof NearbyGameCoordinator>[0])
  coordinator.connect()
  onStart?.({ track: {}, car: 'blue', laps: 2, lighting: 'day', weather: 'clear', gridSlot: 0, startsAt: 10 })
  expect(start).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ mode: 'race', overlay: { type: 'none' } }))
})

it('returns to the lobby with an error when the room disconnects in Garage', () => {
  const state = { mode: 'home', overlay: { type: 'garage', returnTo: 'nearby' },
    preferences: {} } as unknown as AppSnapshot
  const update = vi.fn()
  let changed: (() => void) | undefined
  const nearby = {
    setIdentity: vi.fn(), setDisplayName: vi.fn(), onStart: () => () => undefined,
    onCountdown: () => () => undefined,
    subscribe: (callback: () => void) => { changed = callback; return () => undefined },
    snapshot: () => ({ phase: 'idle', error: 'Room disconnected.' }),
  }
  const coordinator = new NearbyGameCoordinator({ snapshot: () => state, update, nearby } as unknown as ConstructorParameters<typeof NearbyGameCoordinator>[0])
  coordinator.connect()
  changed?.()
  expect(update).toHaveBeenCalledWith(expect.objectContaining({ overlay: { type: 'nearby' }, notice: 'Room disconnected.' }))
})
