import { vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { raceFeedback } from '../fixtures/raceFeedback'
import type { RaceControlsPort } from '@/application/ports/input'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { UiControllerPort, UiRuntime } from '@/ui/uiHost'

export function createUiControllerStub(
  snapshot: UiControllerPort['snapshot'],
  subscribe: UiControllerPort['subscribe'] = vi.fn(() => () => undefined),
): UiControllerPort {
  return { snapshot, dispatch: vi.fn<(command: AppCommand) => void>(), subscribe }
}

export function createAppUpdates() {
  let listener: ((snapshot: AppSnapshot) => void) | undefined
  const subscribe: UiControllerPort['subscribe'] = next => {
    listener = next
    return () => { listener = undefined }
  }
  return { subscribe, update: (snapshot: AppSnapshot) => listener?.(snapshot) }
}

export function createRaceSnapshot(overrides: Partial<RaceSessionSnapshot> = {}): RaceSessionSnapshot {
  return {
    track: null,
    setup: null,
    state: null,
    telemetry: {
      phase: 'countdown',
      countdown: 3.7,
      elapsed: 0,
      position: 1,
      vehicleCount: 4,
      lap: 0,
      totalLaps: 3,
    },
    standings: [],
    result: null,
    ...overrides,
  }
}

export function createRaceSessionStub(
  snapshot: RaceSessionPort['snapshot'] = () => createRaceSnapshot(),
  subscribe: RaceSessionPort['subscribe'] = vi.fn(() => () => undefined),
): RaceSessionPort {
  return {
    start: vi.fn(),
    restart: vi.fn(),
    abandon: vi.fn(),
    stop: vi.fn(),
    resetPlayer: vi.fn(),
    setPaused: vi.fn(),
    advance: vi.fn(),
    snapshot,
    subscribe,
    destroy: vi.fn(),
  }
}

export function createRaceControlsStub(): RaceControlsPort {
  return {
    snapshot: vi.fn(() => ({
      steering: 0,
      throttle: 1,
      braking: false,
    })),
    setKeyboard: vi.fn(),
    onDriverAction: vi.fn(() => () => undefined),
    setPedalKeyboard: vi.fn(),
    consumeBoostRequest: vi.fn(() => false),
    beginSteeringButton: vi.fn(),
    setSteeringButtonKeyboard: vi.fn(),
    beginSteering: vi.fn(),
    updateSteering: vi.fn(),
    beginBrake: vi.fn(),
    beginThrottle: vi.fn(),
    beginBoost: vi.fn(),
    setBoostKeyboard: vi.fn(),
    endPointer: vi.fn(),
    onReset: vi.fn(() => () => undefined),
    reset: vi.fn(),
  }
}

export function createUiRuntime(): UiRuntime {
  return {
    geometry: new TrackGeometryService(),
    raceSession: createRaceSessionStub(),
    raceControls: createRaceControlsStub(),
    feedback: raceFeedback(),
  }
}
