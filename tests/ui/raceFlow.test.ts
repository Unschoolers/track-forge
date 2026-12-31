// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type {
  RaceSessionPort,
  RaceSessionSnapshot,
} from '@/application/race/raceSession'
import { RaceSession } from '@/application/race/raceSession'
import { raceLoadProgress } from '@/presentation/raceLoadProgress'
import type { RaceStep } from '@/domain/race/raceEngine'
import type { RaceControlsPort } from '@/application/ports/input'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { DomUiHost } from '@/ui/uiHost'
import { createRaceHud } from '@/ui/screens/raceHud'
import { RaceInputController } from '@/phaser/input/raceInput'
import { bindRacePointer, type RacePointerBinding } from '@/phaser/input/racePointer'

const track = createStarterTrack(asTrackId('race-flow'), 1)

function appSnapshot(
  overlay: AppSnapshot['overlay'] = { type: 'none' },
): AppSnapshot {
  return {
    mode: 'race',
    paused: overlay.type === 'pause',
    overlay,
    tracks: [track],
    currentTrack: track,
    editor: createEditorState(track.points, track.trees),
    editorUi: {
      tool: 'draw',
      surface: 'street',
      structure: 'overpass',
      terrainBrush: { mode: 'raise', radius: 48 },
      grid: false,
      cameraRequest: null,
      selectedCrossing: null,
      selectedPoint: null,
    },
    preferences: {
      car: 'blue',
      difficulty: 'normal',
          audioEnabled: true,
      hapticsEnabled: true,
      dynamicZoomEnabled: true,
    },
    scoresByTrack: {},
    notice: null,
  }
}

function raceSnapshot(
  overrides: Partial<RaceSessionSnapshot['telemetry']> = {},
): RaceSessionSnapshot {
  return {
    track,
    setup: { car: 'blue', difficulty: 'normal', laps: 3 },
    state: null,
    telemetry: {
      phase: 'running',
      countdown: 0,
      elapsed: 65.432,
      position: 2,
      vehicleCount: 4,
      lap: 1,
      totalLaps: 3,
      ...overrides,
    },
    standings: [],
    result: null,
  }
}

const mounts: { destroy(): void }[] = []
const bindings: RacePointerBinding[] = []

afterEach(() => {
  for (const binding of bindings.splice(0)) binding.destroy()
  for (const mount of mounts.splice(0)) mount.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function requiredElement(parent: ParentNode, selector: string): HTMLElement {
  const found = parent.querySelector<HTMLElement>(selector)
  if (!found) throw new Error(`Missing element: ${selector}`)
  return found
}

function pointer(type: string, id: number, x = 0, pointerType = 'mouse'): PointerEvent {
  return new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, clientX: x, pointerType })
}

function raceFixture(providedControls?: RaceControlsPort, providedSession?: RaceSessionPort, manual = false) {
  const root = document.createElement('div')
  document.body.append(root)
  let appListener: ((snapshot: AppSnapshot) => void) | undefined
  const raceListeners = new Set<(snapshot: RaceSessionSnapshot) => void>()
  let race = raceSnapshot()
  const controller = {
    snapshot: () => {
      const app = appSnapshot()
      return manual ? { ...app, preferences: { ...app.preferences, pedalMode: 'manual' as const } } : app
    },
    dispatch: vi.fn<(command: AppCommand) => void>(),
    subscribe: vi.fn((listener: (snapshot: AppSnapshot) => void) => {
      appListener = listener
      return () => {
        appListener = undefined
      }
    }),
  }
  const mockSession: RaceSessionPort = {
    start: vi.fn(),
    restart: vi.fn(),
    abandon: vi.fn(),
    stop: vi.fn(),
    resetPlayer: vi.fn(),
    setPaused: vi.fn(),
    advance: vi.fn(),
    snapshot: () => race,
    subscribe: vi.fn((listener) => {
      raceListeners.add(listener)
      return () => raceListeners.delete(listener)
    }),
    destroy: vi.fn(),
  }
  const raceSession = providedSession ?? mockSession
  const controls: RaceControlsPort = providedControls ?? {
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
  return {
    root, controller, controls, raceSession,
    updateApp: (snapshot: AppSnapshot) => appListener?.(snapshot),
    updateRace: (snapshot: RaceSessionSnapshot) => {
      race = snapshot
      for (const listener of raceListeners) listener(snapshot)
    },
  }
}

// Only host-level navigation, recovery and dispatch tests need the application mount.
function setup(providedControls?: RaceControlsPort, providedSession?: RaceSessionPort) {
  const fixture = raceFixture(providedControls, providedSession)
  const host = new DomUiHost(fixture.root, fixture.controller, {
    raceSession: fixture.raceSession,
    raceControls: fixture.controls,
    geometry: new TrackGeometryService(),
    feedback: {
      unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(),
      silenceContinuous: vi.fn(), destroy: vi.fn(),
    },
  })
  host.mount()
  mounts.push(host)
  return { ...fixture, host }
}

// HUD-only tests drive the real component directly through its narrow session port.
function setupHud(controls?: RaceControlsPort, manual = false, showGhost = true) {
  const fixture = raceFixture(controls, undefined, manual)
  const snapshot = fixture.controller.snapshot()
  const hud = createRaceHud({ ...snapshot, preferences: { ...snapshot.preferences, showGhost } }, fixture.raceSession, fixture.controls, { pause: vi.fn() })
  fixture.root.append(hud.element)
  mounts.push(hud)
  return { ...fixture, hud }
}

function recoverySession() {
  let finishing = false
  const step: RaceStep = (state) => ({
    state: {
      ...state,
      phase: finishing ? 'finished' : 'running',
      tick: state.tick + 1,
      elapsed: 23,
      vehicles: state.vehicles.map((vehicle) => vehicle.player
        ? { ...vehicle, x: vehicle.x + 1000, y: vehicle.y + 1000, speed: 20, lap: 1, nextSector: 2 }
        : vehicle),
    },
    events: finishing ? [{ type: 'race-finished', reason: 'water' }] : [],
  })
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => false, removeTrack: () => false },
    random: { next: () => 0.5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
    step,
  })
  session.start(track, { car: 'blue', difficulty: 'normal', laps: 3 })
  return { session, finish: () => { finishing = true } }
}

describe('race UI flow', () => {
  it('shows the minimap and player on the race HUD once the race is ready', () => {
    const { root, updateRace } = setup()
    const map = requiredElement(root, '.race-minimap')
    expect(map.hidden).toBe(true)
    const session = recoverySession().session
    updateRace(session.snapshot())
    expect(map.hidden).toBe(false)
    expect(map.querySelector('svg')).not.toBeNull()
    expect(map.querySelector('[data-map-player]')).not.toBeNull()
    session.destroy()
  })

  it('shows the missed gate countdown and recovers immediately', () => {
    const controls = new RaceInputController()
    const step: RaceStep = (state) => {
      return {
        state: {
          ...state,
          tick: state.tick + 1,
          elapsed: state.elapsed || 2,
          missedCheckpoint: { gate: 1, remainingSeconds: 1.8, position: { x: 25, y: 20 } },
        },
        events: [],
      }
    }
    const session = new RaceSession({
      scoreStore: { forTrack: () => [], record: () => false, removeTrack: () => false },
      random: { next: () => 0.5 },
      feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
      step,
    })
    session.start(track, { car: 'blue', difficulty: 'normal', laps: 1 })
    const { root } = setup(controls, session)
    const warning = requiredElement(root, '[data-checkpoint-warning]')
    expect(warning.hidden).toBe(true)
    session.advance(3.8, controls.snapshot())
    expect(warning.hidden).toBe(false)
    expect(warning.textContent).toContain('MISSED CHECKPOINT 1')
    expect(warning.textContent).toContain('Reset in 2 s')
    controls.setKeyboard('ArrowRight', true)
    const resetNow = requiredElement(warning, 'button[data-action="reset-checkpoint"]')
    const resetPlayer = vi.spyOn(session, 'resetPlayer')
    resetNow.click() // Keyboard / mouse / accessible activation
    expect(resetPlayer).toHaveBeenCalledTimes(1)
    expect(warning.hidden).toBe(true)
    expect(controls.snapshot().steering).toBe(0)
    expect(session.snapshot().telemetry.elapsed).toBeCloseTo(2)
    expect(session.snapshot().state?.elapsed).toBe(2)

    // The next miss must also respond directly to a mobile touch down.
    // A synthesized click is not reliable if the player has another finger
    // on steering or brake, so do not rely on .click() alone.
    session.advance(1 / 60, controls.snapshot())
    expect(warning.hidden).toBe(false)
    expect((resetNow as HTMLButtonElement).disabled).toBe(true)
    resetNow.click()
    expect(resetPlayer).toHaveBeenCalledTimes(1)
    for (let tick = 1; tick < 60; tick++) session.advance(1 / 60, controls.snapshot())
    expect((resetNow as HTMLButtonElement).disabled).toBe(false)
    controls.beginSteering(21, 0.65)
    controls.beginBrake(22)
    expect(controls.snapshot()).toMatchObject({ steering: 0.65, braking: true })
    const touch = pointer('pointerdown', 24, 0, 'touch')
    expect(resetNow.dispatchEvent(touch)).toBe(false) // preventDefault: no synthetic mouse action
    expect(resetPlayer).toHaveBeenCalledTimes(2)
    expect(warning.hidden).toBe(true)
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
    resetNow.click() // A late compatibility click must not reset twice.
    expect(resetPlayer).toHaveBeenCalledTimes(2)
  })

  it('recovers on a second touch without a click and clears held steering and braking', () => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    session.advance(3.7, controls.snapshot())
    session.advance(1 / 60, controls.snapshot())
    const { root } = setup(controls, session)
    const pad = requiredElement(root, '[data-race-steering]')
    const indicator = requiredElement(pad, '.steering-wheel-indicator')
    const brake = requiredElement(root, '[data-action="brake"]')
    const recover = requiredElement(root, 'button[data-action="recover"]') as HTMLButtonElement
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    bindings.push(bindRacePointer(canvas, 'steering', controls))

    expect(recover.textContent).toBe('RECOVER')
    expect(recover.disabled).toBe(false)
    canvas.dispatchEvent(pointer('pointerdown', 21, 800, 'touch'))
    canvas.dispatchEvent(pointer('pointermove', 21, 896, 'touch'))
    pad.dispatchEvent(pointer('pointerdown', 22, 100))
    pad.dispatchEvent(pointer('pointermove', 22, 196))
    brake.dispatchEvent(pointer('pointerdown', 23, 0, 'touch'))
    controls.setKeyboard('ArrowDown', true)
    expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })

    const before = session.snapshot()
    recover.dispatchEvent(pointer('pointerdown', 24, 0, 'touch'))
    const after = session.snapshot()
    expect(after.state?.vehicles[0]?.x).not.toBe(before.state?.vehicles[0]?.x)
    expect(after.state?.vehicles[0]).toMatchObject({ speed: 0, lap: 1, nextSector: 2 })
    expect(after.telemetry).toMatchObject({ elapsed: 23, lap: 1 })
    expect(recover.disabled).toBe(true)
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
    expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
    expect(indicator.style.transform).toBe('rotate(0deg)')
    expect(brake.classList.contains('pressed')).toBe(false)

    canvas.dispatchEvent(pointer('pointermove', 21, 704))
    pad.dispatchEvent(pointer('pointermove', 22, 4))
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
    canvas.dispatchEvent(pointer('pointerdown', 21, 800))
    canvas.dispatchEvent(pointer('pointermove', 21, 704))
    expect(controls.snapshot().steering).toBe(-1)
    canvas.dispatchEvent(pointer('pointerup', 21))
    pad.dispatchEvent(pointer('pointerdown', 22, 100))
    pad.dispatchEvent(pointer('pointermove', 22, 4))
    expect(controls.snapshot().steering).toBe(-1)
  })

  it('locks both the Recover button and direct session requests for one running second', () => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    session.advance(3.7, controls.snapshot())
    session.advance(1 / 60, controls.snapshot())
    const { root } = setup(controls, session)
    const recover = requiredElement(root, 'button[data-action="recover"]') as HTMLButtonElement
    recover.dispatchEvent(pointer('pointerdown', 24, 0, 'pen'))
    const first = session.snapshot()
    expect(recover.disabled).toBe(true)
    expect(first.recoveryCooldownUntilTick).toBe((first.state?.tick ?? 0) + 60)
    for (let tick = 0; tick < 59; tick++) session.advance(1 / 60, controls.snapshot())
    expect(recover.disabled).toBe(true)
    const before = session.snapshot()
    controls.setKeyboard('ArrowRight', true)
    recover.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    session.resetPlayer()
    expect(session.snapshot()).toBe(before)
    expect(controls.snapshot().steering).toBe(1)
    session.advance(1 / 60, controls.snapshot())
    expect(recover.disabled).toBe(false)
    // Releasing a held pen after cooldown must not recover a second time.
    const ready = session.snapshot()
    recover.dispatchEvent(pointer('pointerup', 24, 0, 'pen'))
    recover.dispatchEvent(pointer('click', 24, 0, 'pen'))
    expect(session.snapshot()).toBe(ready)
    recover.dispatchEvent(pointer('pointerdown', 25))
    recover.dispatchEvent(pointer('pointerup', 25))
    expect(session.snapshot()).toBe(ready)
    recover.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(recover.disabled).toBe(true)
    expect(session.snapshot().recoveryCooldownUntilTick).toBe((first.recoveryCooldownUntilTick ?? 0) + 60)
    session.restart()
    expect(session.snapshot().recoveryCooldownUntilTick).toBe(0)
    session.destroy()
  })

  it('disables and rejects recovery during countdown, pause, and after finish', () => {
    const controls = new RaceInputController()
    const { session, finish } = recoverySession()
    const { root } = setup(controls, session)
    const recover = requiredElement(root, 'button[data-action="recover"]') as HTMLButtonElement
    const assertRejected = () => {
      expect(recover.disabled).toBe(true)
      controls.setKeyboard('a', true)
      controls.setKeyboard(' ', true)
      const before = session.snapshot()
      recover.dispatchEvent(pointer('pointerdown', 24, 0, 'touch'))
      recover.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(session.snapshot()).toBe(before)
      expect(controls.snapshot()).toMatchObject({ steering: -1, braking: true })
      controls.reset()
    }
    assertRejected()
    session.advance(3.7, controls.snapshot())
    session.advance(1 / 60, controls.snapshot())
    expect(recover.disabled).toBe(false)
    session.setPaused(true)
    assertRejected()
    session.setPaused(false)
    expect(recover.disabled).toBe(false)
    finish()
    session.advance(1 / 60, controls.snapshot())
    assertRejected()
  })

  it('shows preparation only for the loading HUD and restores the first real cue', () => {
    const { root, updateRace, raceSession, hud } = setupHud()
    const progress = raceLoadProgress(raceSession)
    progress.report(0.42)
    updateRace(raceSnapshot({ phase: 'countdown', countdown: 3.7 }))
    const signal = requiredElement(root, '.race-countdown')
    const value = requiredElement(root, '[data-race-countdown]')
    expect(signal.dataset.signal).toBe('loading')
    expect(signal.textContent).toBe('42%')
    expect(value.textContent).toBe('')
    progress.report(undefined)
    expect(signal.dataset.signal).toBe('red')
    expect(value.textContent).toBe('3')
    hud.destroy()
    progress.report(0.9)
    expect(signal.dataset.signal).toBe('red')
  })

  it('patches live telemetry without replacing the race screen', () => {
    const { root, updateRace } = setupHud()
    const screen = root.querySelector('[data-screen="race"]')

    expect(root.querySelector('[data-race-position]')?.textContent).toBe('2/4')
    expect(root.querySelector('[data-race-lap]')?.textContent).toBe('2/3')
    expect(root.querySelector('[data-race-time]')?.textContent).toBe(
      '01:05.432',
    )
    expect(requiredElement(root, '[data-race-lap-times]').hidden).toBe(true)

    updateRace(
      raceSnapshot({
        phase: 'countdown',
        countdown: 3.7,
        elapsed: 0,
        position: 1,
      }),
    )
    expect(root.querySelector('[data-screen="race"]')).toBe(screen)
    const countdown = requiredElement(root, '[data-race-countdown]')
    const lights = requiredElement(root, '.race-countdown')
    expect(countdown.textContent).toBe('3')
    expect(lights.dataset.signal).toBe('red')

    updateRace(raceSnapshot({ phase: 'countdown', countdown: 0.8, elapsed: 0 }))
    expect(countdown.textContent).toBe('1')
    expect(lights.dataset.signal).toBe('yellow')

    updateRace(raceSnapshot({ phase: 'running', elapsed: 0.05 }))
    expect(countdown.textContent).toBe('GO')
    expect(lights.dataset.signal).toBe('green')
  })

  it('keeps the race clock at three fractional digits across second and minute boundaries', () => {
    const { root, updateRace } = setupHud()
    const clock = requiredElement(root, '[data-race-time]')
    const cases = [
      [1.983333333333331, '00:01.983'],
      [1.9999999999999978, '00:02.000'],
      [2.0166666666666644, '00:02.016'],
      [59.99999999999999, '01:00.000'],
    ] as const
    for (const [elapsed, label] of cases) {
      updateRace(raceSnapshot({ phase: 'running', elapsed }))
      expect(root.querySelector('[data-race-time]')).toBe(clock)
      expect(clock.textContent).toBe(label)
    }
  })

  it('keeps the timer groups stable and labels lap versus route progress', () => {
    const { root, updateRace } = setupHud()
    const clock = requiredElement(root, '[data-race-time]')
    const whole = requiredElement(clock, '.race-number-main')
    const fraction = requiredElement(clock, '.race-number-suffix')
    expect(whole.textContent).toBe('01:05')
    expect(fraction.textContent).toBe('.432')
    expect(root.querySelector('.race-lap-line')?.textContent).toBe('LAP 2/3')
    expect(root.querySelector('[data-action="pause"]')?.getAttribute('aria-label')).toBe('Pause race')
    updateRace(raceSnapshot({ elapsed: 66.01, routeKind: 'point-to-point', routeProgress: .5 }))
    expect(clock.querySelector('.race-number-main')).toBe(whole)
    expect(clock.querySelector('.race-number-suffix')).toBe(fraction)
    expect(clock.textContent).toBe('01:06.010')
    expect(root.querySelector('.race-lap-line')?.textContent).toBe('PROGRESS 50%')
  })

  it('marks the current lap and switches to distance for a single circuit', () => {
    const { root, updateRace } = setupHud()
    const meter = requiredElement(root, '.race-progress-meter')
    expect(Array.from(meter.children, node => node.className)).toEqual(['complete', 'current', 'pending'])
    const current = meter.querySelector('.current')
    updateRace(raceSnapshot({ lap: 1, totalLaps: 3, routeProgress: .68 }))
    expect(meter.querySelector('.current')).toBe(current)
    expect(meter.style.getPropertyValue('--lap-fill')).toBe('68%')
    updateRace(raceSnapshot({ totalLaps: 1, lap: 0, routeProgress: .42 }))
    expect(root.querySelector('.race-lap-line')?.textContent).toBe('PROGRESS 42%')
    expect(requiredElement(root, '.race-progress-meter i').style.width).toBe('42%')
  })

  it('highlights fresh splits without inventing a reference time', () => {
    const { root, updateRace } = setupHud()
    const split = requiredElement(root, '[data-race-split]')
    const latestSplit = { lap: 1, gate: 2, time: 10 }
    updateRace(raceSnapshot({ elapsed: 10.1, latestSplit }))
    expect(split.dataset.splitTone).toBe('recent')
    const ghost = (ghostGap: number, elapsed: number): RaceSessionSnapshot => ({
      ...raceSnapshot({ elapsed, latestSplit, ghostGap }),
      setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'ghost' },
      ghostTime: 90,
    })
    updateRace(ghost(-.2, 10.1))
    expect(split.dataset.splitTone).toBe('ahead')
    expect(root.querySelector('[data-race-ghost-gap]')?.getAttribute('data-gap-tone')).toBe('ahead')
    updateRace(ghost(.3, 10.2))
    expect(split.dataset.splitTone).toBe('behind')
    updateRace(ghost(.3, 11))
    expect(split.dataset.splitTone).toBe('')
  })

  function ghostCheckpoint(elapsed: number, ghostGap: number | null, time = 10): RaceSessionSnapshot {
    const latestSplit = { lap: 1, gate: 2, time }
    return {
      ...raceSnapshot({ elapsed, latestSplit, ghostGap }),
      setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'ghost' },
      ghostTime: 90,
    }
  }

  it('holds a gap for one second before the fade and refreshes even identical gaps with the car hidden', () => {
    const { root, updateRace } = setupHud(undefined, false, false)
    const cue = requiredElement(root, '[data-race-gap-cue]')
    expect(cue.hidden).toBe(true)
    updateRace(ghostCheckpoint(10.999, -.542))
    expect(cue.hidden).toBe(false)
    expect(cue.dataset.fading).toBe('false')
    updateRace(ghostCheckpoint(11, -.542))
    expect(cue.dataset.fading).toBe('true')
    updateRace(ghostCheckpoint(11, -.542, 11))
    expect(cue.dataset.fading).toBe('false')
    updateRace(ghostCheckpoint(12.2, -.542, 11))
    expect(cue.hidden).toBe(true)
    expect(requiredElement(root, '[data-race-ghost-gap]').textContent).toBe('GAP −542 ms')
  })

  it.each([
    [-.542, '−542 ms', 'ahead'], [.765, '+765 ms', 'behind'], [0, '0 ms', ''],
    [-.0004, '0 ms', ''], [.9999, '+1.000 s', 'behind'], [-1.234, '−1.234 s', 'ahead'],
  ] as const)('formats a checkpoint gap of %s seconds', (delta, label, tone) => {
    const { root, updateRace } = setupHud()
    const cue = requiredElement(root, '[data-race-gap-cue]')
    updateRace(ghostCheckpoint(10, delta))
    expect(cue.textContent).toBe(label)
    expect(cue.dataset.gapTone).toBe(tone)
  })

  it('clears invalid gaps and gives pause and missed checkpoints priority', () => {
    const { root, updateRace } = setupHud()
    const cue = requiredElement(root, '[data-race-gap-cue]')
    const ghost = ghostCheckpoint(10, .765)
    const { session } = recoverySession()
    const state = session.snapshot().state
    session.destroy()
    if (!state) throw new Error('Missing race state')
    const missedCheckpoint = { gate: 1, remainingSeconds: 1, position: { x: 25, y: 20 } }
    for (const blocked of [
      ghostCheckpoint(10, null), ghostCheckpoint(10, Number.NaN), raceSnapshot(ghost.telemetry),
      { ...ghost, telemetry: raceSnapshot({ ghostGap: .765, elapsed: 10 }).telemetry },
      { ...ghost, state: { ...state, paused: true } }, { ...ghost, state: { ...state, missedCheckpoint } },
    ]) {
      updateRace(ghost)
      expect(cue.hidden).toBe(false)
      updateRace(blocked)
      expect(cue.hidden).toBe(true)
    }
  })

  it('keeps the hidden boost action disabled outside boost practice', () => {
    const { root, controls } = setupHud()
    const boost = root.querySelector<HTMLButtonElement>('button[data-action="boost"]')
    if (!boost) throw new Error('Missing boost button')
    expect(boost.disabled).toBe(true)

    boost.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(controls.setBoostKeyboard).not.toHaveBeenCalled()
  })

  it('does not mutate the HUD for a repeated identical race snapshot', () => {
    const { root, updateRace } = setupHud()
    const snapshot = raceSnapshot()
    updateRace(snapshot)
    const observer = new MutationObserver(() => undefined)
    observer.observe(root, { attributes: true, childList: true, characterData: true, subtree: true })

    updateRace(snapshot)

    expect(observer.takeRecords()).toHaveLength(0)
    observer.disconnect()
  })

  it('temporarily hides race celebrations while a missed-checkpoint reset warning is visible', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { root, updateRace } = setupHud()
    const banner = requiredElement(root, '.race-event-banner')
    const warning = requiredElement(root, '[data-checkpoint-warning]')
    const reset = warning.querySelector<HTMLButtonElement>('button[data-action="reset-checkpoint"]')
    if (!reset) throw new Error('Missing checkpoint reset button')

    updateRace(raceSnapshot({ position: 1 }))
    now = 600
    updateRace(raceSnapshot({ position: 1 }))
    expect(banner.classList.contains('visible')).toBe(true)
    const eventTitle = banner.querySelector('.race-event-title')?.textContent

    const fixtureSession = recoverySession().session
    const state = fixtureSession.snapshot().state
    fixtureSession.destroy()
    if (!state) throw new Error('Missing race state for checkpoint-warning fixture')
    updateRace({
      ...raceSnapshot({ position: 1 }),
      state: {
        ...state,
        phase: 'running',
        paused: false,
        missedCheckpoint: { gate: 1, remainingSeconds: 1.8, position: { x: 25, y: 20 } },
      },
    })

    expect(warning.hidden).toBe(false)
    expect(reset.disabled).toBe(false)
    expect(banner.hidden).toBe(true)
    expect(banner.querySelector('.race-event-title')?.textContent).toBe(eventTitle)

    now = 800
    updateRace(raceSnapshot({ position: 1 }))
    expect(warning.hidden).toBe(true)
    expect(banner.hidden).toBe(false)
    expect(banner.classList.contains('visible')).toBe(true)
    expect(banner.querySelector('.race-event-title')?.textContent).toBe(eventTitle)
  })

  it('confirms overtakes after 600 ms without interrupting an active banner', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { root, updateRace } = setupHud()
    const banner = requiredElement(root, '.race-event-banner')
    const position = requiredElement(root, '[data-race-position]')
    expect(banner.textContent).toBe('')

    updateRace(raceSnapshot({ position: 1 }))
    expect(position.textContent).toBe('1/4') // The live position never lags.
    expect(banner.textContent).toBe('')
    now = 599
    updateRace(raceSnapshot({ position: 1 }))
    expect(banner.textContent).toBe('')
    now = 600
    updateRace(raceSnapshot({ position: 1 }))
    expect(banner.dataset.kind).toBe('lead')
    expect(banner.querySelector('.race-event-title')?.textContent).toBe('LEAD TAKEN!')
    expect(banner.textContent).toContain('1 PLACE GAINED')
    const currentTitle = banner.querySelector('.race-event-title')

    now = 750
    updateRace(raceSnapshot({ position: 3 }))
    expect(position.textContent).toBe('3/4')
    now = 1350
    updateRace(raceSnapshot({ position: 3 }))
    expect(banner.querySelector('.race-event-title')).toBe(currentTitle)
    expect(banner.textContent).not.toContain('P1/4')
    now = 2250 // The first celebration has now finished.
    updateRace(raceSnapshot({ position: 3 }))
    expect(banner.dataset.kind).toBe('loss')
    expect(banner.textContent).toContain('2 PLACES LOST')
    updateRace({ ...raceSnapshot({ position: 1 }), setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'time-trial' } })
    expect(banner.dataset.kind).toBe('loss')
  })

  it('waits for confirmed nearby rank and never invents a pass when it becomes known', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { root, updateRace } = setupHud()
    const nearbyAt = (position: number, positionKnown: boolean): RaceSessionSnapshot => ({
      ...raceSnapshot({ position, positionKnown, vehicleCount: 2 }),
      setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'nearby' },
    })
    const position = requiredElement(root, '[data-race-position]')
    const banner = requiredElement(root, '.race-event-banner')
    updateRace(nearbyAt(2, false))
    expect(position.textContent).toBe('LIVE')
    now = 100
    updateRace(nearbyAt(2, true))
    expect(position.textContent).toBe('2/2')
    expect(banner.textContent).toBe('')
    now = 110
    updateRace(nearbyAt(1, true))
    expect(position.textContent).toBe('1/2')
    expect(banner.textContent).toBe('')
    now = 709
    updateRace(nearbyAt(1, true))
    expect(banner.textContent).toBe('')
    now = 710
    updateRace(nearbyAt(1, true))
    expect(banner.querySelector('.race-event-title')?.textContent).toBe('LEAD TAKEN!')

    now = 900
    updateRace(nearbyAt(1, false))
    expect(position.textContent).toBe('LIVE')
    now = 1000
    updateRace(nearbyAt(2, true))
    expect(position.textContent).toBe('2/2')
    now = 2500
    updateRace(nearbyAt(2, true))
    expect(banner.textContent).toBe('')
  })

  it('drops a pending rank change on countdown and on the next race run', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { root, updateRace } = setupHud()
    const banner = requiredElement(root, '.race-event-banner')

    updateRace(raceSnapshot({ position: 1 }))
    now = 350
    updateRace(raceSnapshot({ position: 1, phase: 'countdown', elapsed: 0 }))
    now = 900
    updateRace(raceSnapshot({ position: 1 }))
    expect(banner.textContent).toBe('')

    now = 1000
    updateRace(raceSnapshot({ position: 2 }))
    now = 1800
    updateRace({ ...raceSnapshot({ position: 2 }), runId: 99 })
    now = 2500
    updateRace({ ...raceSnapshot({ position: 2 }), runId: 99 })
    expect(banner.textContent).toBe('')
  })

  it('exposes separate manual pedals and releases each touch independently', () => {
    const controls = new RaceInputController()
    const { root, updateRace } = setupHud(controls, true)
    const simulation = raceSnapshot()
    const simulationSetup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 3 }
    updateRace({ ...simulation, setup: simulationSetup })
    const throttle = requiredElement(root, '[data-action="throttle"]')
    const brake = requiredElement(root, '[data-action="brake"]')
    const pad = requiredElement(root, '[data-race-steering]')
    expect(throttle.hidden).toBe(false)
    pad.dispatchEvent(pointer('pointerdown', 1, 100))
    window.dispatchEvent(pointer('pointermove', 1, 196))
    throttle.dispatchEvent(pointer('pointerdown', 2))
    brake.dispatchEvent(pointer('pointerdown', 3))
    expect(controls.snapshot()).toEqual({ steering: 1, throttle: 1, braking: true })
    window.dispatchEvent(pointer('pointercancel', 2))
    expect(controls.snapshot()).toEqual({ steering: 1, throttle: 0, braking: true })
    expect(throttle.classList.contains('pressed')).toBe(false)
    throttle.dispatchEvent(pointer('pointerdown', 4))
    updateRace({ ...simulation, setup: simulationSetup,
      state: { paused: true, vehicles: [] } as unknown as RaceSessionSnapshot['state'] })
    expect(controls.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
    updateRace(raceSnapshot())
    expect(controls.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
  })

  it('keeps held gas through GO but clears controls on pause and resume', () => {
    const controls = new RaceInputController()
    const { root, updateRace } = setupHud(controls, true)
    const raceSetup = { car: 'blue' as const, difficulty: 'normal' as const, laps: 3 }
    const countdown = raceSnapshot({ phase: 'countdown' })
    updateRace({ ...countdown, setup: raceSetup })
    requiredElement(root, '[data-action="throttle"]').dispatchEvent(pointer('pointerdown', 51))
    updateRace({ ...raceSnapshot(), setup: raceSetup })
    expect(controls.snapshot().throttle).toBe(1)
    updateRace({ ...raceSnapshot(), setup: raceSetup, state: { paused: true, vehicles: [] } as unknown as RaceSessionSnapshot['state'] })
    expect(controls.snapshot().throttle).toBe(0)
    controls.setKeyboard('w', true)
    updateRace({ ...raceSnapshot(), setup: raceSetup })
    expect(controls.snapshot().throttle).toBe(0)
  })

  it('holds focused pedal with Enter or Space without sending Space to global braking', () => {
    const controls = new RaceInputController()
    const { root, updateRace } = setupHud(controls, true)
    updateRace(raceSnapshot())
    const throttle = requiredElement(root, '[data-action="throttle"]')
    const brake = requiredElement(root, '[data-action="brake"]')
    const globalKey = vi.fn()
    window.addEventListener('keydown', globalKey)
    try {
      throttle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
      expect(controls.snapshot()).toMatchObject({ throttle: 1, braking: false })
      expect(globalKey).not.toHaveBeenCalled()
      throttle.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }))
      expect(controls.snapshot().throttle).toBe(0)
      throttle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(controls.snapshot().throttle).toBe(1)
      throttle.dispatchEvent(new FocusEvent('blur'))
      expect(controls.snapshot().throttle).toBe(0)
      throttle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }))
      expect(controls.snapshot().throttle).toBe(0)
      brake.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(controls.snapshot().braking).toBe(true)
      brake.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(controls.snapshot().braking).toBe(false)
    } finally {
      window.removeEventListener('keydown', globalKey)
    }
  })

  it('pauses once on touch while driving and still accepts accessible clicks', () => {
    const controls = new RaceInputController()
    const { root, controller } = setup(controls)
    const pause = requiredElement(root, '[data-action="pause"]')
    const pad = requiredElement(root, '[data-race-steering]')
    pad.dispatchEvent(pointer('pointerdown', 1, 100, 'touch'))
    pad.dispatchEvent(pointer('pointermove', 1, 196, 'touch'))
    requiredElement(root, '[data-action="brake"]').dispatchEvent(pointer('pointerdown', 2, 0, 'touch'))
    expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })

    pause.dispatchEvent(pointer('pointerdown', 3, 0, 'touch'))
    expect(controller.dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'pause-race' })
    pause.dispatchEvent(pointer('pointerup', 3, 0, 'touch'))
    pause.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(controller.dispatch).toHaveBeenCalledTimes(1)
    pause.click()
    expect(controller.dispatch).toHaveBeenCalledTimes(2)
  })

  it('binds steering, brake, pause, and cancellation to shared controls', () => {
    const { root, controls, controller } = setup()
    const steering = root.querySelector<HTMLElement>('[data-race-steering]')
    const brake = root.querySelector<HTMLElement>('[data-action="brake"]')
    vi.spyOn(steering as HTMLElement, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      width: 200,
      height: 60,
      top: 0,
      right: 200,
      bottom: 60,
      left: 0,
      toJSON: () => ({}),
    })

    steering?.dispatchEvent(pointer('pointerdown', 7, 150))
    steering?.dispatchEvent(pointer('pointermove', 7, 40))
    steering?.dispatchEvent(pointer('pointercancel', 7))
    brake?.dispatchEvent(pointer('pointerdown', 8))
    brake?.dispatchEvent(pointer('pointerup', 8))
    root.querySelector<HTMLButtonElement>('[data-action="pause"]')?.click()

    expect(controls.beginSteering).toHaveBeenCalledWith(7, 0)
    expect(controls.updateSteering).toHaveBeenCalledWith(7, -1)
    expect(controls.endPointer).toHaveBeenCalledWith(7)
    expect(controls.beginBrake).toHaveBeenCalledWith(8)
    expect(controls.endPointer).toHaveBeenCalledWith(8)
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'pause-race' })
  })

  it('steers relative to touchdown with a dead zone and visible marker feedback', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    const indicator = requiredElement(pad, '.steering-wheel-indicator')

    pad.dispatchEvent(pointer('pointerdown', 1, 150))
    expect(controls.snapshot().steering).toBe(0)
    expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
    pad.dispatchEvent(pointer('pointermove', 1, 153))
    expect(controls.snapshot().steering).toBe(0)
    pad.dispatchEvent(pointer('pointermove', 1, 198))
    expect(controls.snapshot().steering).toBeGreaterThan(0.25)
    expect(controls.snapshot().steering).toBeLessThan(0.4)
    expect(root.querySelector('.race-controls')?.hasAttribute('data-steering-learned')).toBe(true)
    pad.dispatchEvent(pointer('pointermove', 1, 246))
    expect(controls.snapshot().steering).toBe(1)
    expect(indicator.style.transform).toBe('rotate(100deg)')
    expect(pad.getAttribute('aria-valuenow')).toBe('1.00')
    pad.dispatchEvent(pointer('pointermove', 1, 54))
    expect(controls.snapshot().steering).toBe(-1)
    expect(indicator.style.transform).toBe('rotate(-100deg)')
    pad.dispatchEvent(pointer('pointerup', 1))
    expect(controls.snapshot().steering).toBe(0)
    expect(indicator.style.transform).toBe('rotate(0deg)')
    expect(root.querySelector('.race-controls')?.hasAttribute('data-steering-learned')).toBe(true)
  })

  it('hands off overlapping steering touches and brakes only on the brake button', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    const indicator = requiredElement(pad, '.steering-wheel-indicator')
    const brake = requiredElement(root, '[data-action="brake"]')

    pad.dispatchEvent(pointer('pointerdown', 1, 120))
    pad.dispatchEvent(pointer('pointermove', 1, 216))
    pad.dispatchEvent(pointer('pointerdown', 2, 200))
    pad.dispatchEvent(pointer('pointermove', 2, 104))
    expect(controls.snapshot()).toMatchObject({ steering: 1, braking: false })
    expect(indicator.style.transform).toBe('rotate(100deg)')
    brake.dispatchEvent(pointer('pointerdown', 3))
    brake.dispatchEvent(pointer('pointerdown', 4))
    expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })
    brake.dispatchEvent(pointer('lostpointercapture', 3))
    expect(controls.snapshot().braking).toBe(true)
    expect(brake.classList.contains('pressed')).toBe(true)
    pad.dispatchEvent(pointer('lostpointercapture', 1))
    expect(controls.snapshot()).toMatchObject({ steering: -1, braking: true })
    expect(indicator.style.transform).toBe('rotate(-100deg)')
    brake.dispatchEvent(pointer('lostpointercapture', 4))
    pad.dispatchEvent(pointer('lostpointercapture', 2))
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
    expect(brake.classList.contains('pressed')).toBe(false)
  })

  it('clears active controls on focus loss, resize, and HUD destruction', () => {
    const controls = new RaceInputController()
    const { root, hud } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    const brake = requiredElement(root, '[data-action="brake"]')
    for (const event of ['blur', 'resize']) {
      pad.dispatchEvent(pointer('pointerdown', 1, 100))
      pad.dispatchEvent(pointer('pointermove', 1, 196))
      brake.dispatchEvent(pointer('pointerdown', 2))
      window.dispatchEvent(new Event(event))
      expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
      expect(brake.classList.contains('pressed')).toBe(false)
      expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
    }
    pad.dispatchEvent(pointer('pointerdown', 3, 100))
    pad.dispatchEvent(pointer('pointermove', 3, 196))
    brake.dispatchEvent(pointer('pointerdown', 4))
    hud.destroy()
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
  })

  it('uses window events if capture fails and releases outside the pad', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    Object.defineProperty(pad, 'setPointerCapture', { value: () => { throw new Error('capture unavailable') } })
    pad.dispatchEvent(pointer('pointerdown', 11, 300))
    window.dispatchEvent(pointer('pointermove', 11, 396))
    expect(controls.snapshot().steering).toBe(1)
    window.dispatchEvent(pointer('pointerup', 11))
    expect(controls.snapshot().steering).toBe(0)
  })

  it('releases an uncaptured steering pointer when it leaves the viewport', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    const indicator = requiredElement(pad, '.steering-wheel-indicator')
    pad.dispatchEvent(pointer('pointerdown', 11, 300))
    window.dispatchEvent(pointer('pointermove', 11, 396))
    const leave = pointer('pointerout', 11)
    Object.defineProperty(leave, 'relatedTarget', { value: null })
    window.dispatchEvent(leave)
    expect(controls.snapshot().steering).toBe(0)
    expect(indicator.style.transform).toBe('rotate(0deg)')
  })

  it('keeps a captured steering pointer active when it leaves the viewport', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    Object.defineProperties(pad, {
      setPointerCapture: { value: () => undefined },
      hasPointerCapture: { value: () => true },
      releasePointerCapture: { value: () => undefined },
    })
    pad.dispatchEvent(pointer('pointerdown', 11, 300))
    window.dispatchEvent(pointer('pointermove', 11, 396))
    const leave = pointer('pointerout', 11)
    Object.defineProperty(leave, 'relatedTarget', { value: null })
    window.dispatchEvent(leave)
    expect(controls.snapshot().steering).toBe(1)
    window.dispatchEvent(pointer('pointerup', 11))
    expect(controls.snapshot().steering).toBe(0)
  })

  it('clears feedback even when capture release races pointer removal', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    const indicator = requiredElement(pad, '.steering-wheel-indicator')
    Object.defineProperties(pad, {
      setPointerCapture: { value: () => undefined },
      hasPointerCapture: { value: () => true },
      releasePointerCapture: { value: () => { throw new Error('pointer already gone') } },
    })
    pad.dispatchEvent(pointer('pointerdown', 11, 300))
    pad.dispatchEvent(pointer('pointermove', 11, 396))
    expect(controls.snapshot().steering).toBe(1)
    expect(indicator.style.transform).toBe('rotate(100deg)')
    pad.dispatchEvent(pointer('pointerup', 11))
    expect(controls.snapshot().steering).toBe(0)
    expect(indicator.style.transform).toBe('rotate(0deg)')
  })

  it('releases steering and braking when the document becomes hidden', () => {
    const controls = new RaceInputController()
    const { root } = setupHud(controls)
    const pad = requiredElement(root, '[data-race-steering]')
    const brake = requiredElement(root, '[data-action="brake"]')
    pad.dispatchEvent(pointer('pointerdown', 11, 300))
    pad.dispatchEvent(pointer('pointermove', 11, 396))
    brake.dispatchEvent(pointer('pointerdown', 12))
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
    expect(brake.classList.contains('pressed')).toBe(false)
  })

  it('shares canvas steering and HUD braking with deterministic cross-surface handoff', () => {
    const controls = new RaceInputController()
    const { root, updateRace } = setupHud(controls)
    const canvas = document.createElement('canvas')
    document.body.append(canvas)
    bindings.push(bindRacePointer(canvas, 'steering', controls))
    const pad = requiredElement(root, '[data-race-steering]')
    const indicator = requiredElement(pad, '.steering-wheel-indicator')
    const brake = requiredElement(root, '[data-action="brake"]')

    canvas.dispatchEvent(pointer('pointerdown', 21, 800))
    canvas.dispatchEvent(pointer('pointermove', 21, 896))
    pad.dispatchEvent(pointer('pointerdown', 22, 130))
    pad.dispatchEvent(pointer('pointermove', 22, 34))
    expect(controls.snapshot()).toMatchObject({ steering: 1, braking: false })
    brake.dispatchEvent(pointer('pointerdown', 23))
    expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })
    expect(indicator.style.transform).toBe('rotate(100deg)')
    canvas.dispatchEvent(pointer('pointerup', 21))
    updateRace(raceSnapshot())
    expect(controls.snapshot()).toMatchObject({ steering: -1, braking: true })
    expect(indicator.style.transform).toBe('rotate(-100deg)')
    brake.dispatchEvent(pointer('pointerup', 23))
    pad.dispatchEvent(pointer('pointercancel', 22))
    expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
  })

  it('renders authoritative results with contextual swap and retry actions', () => {
    const { root, controller, updateApp, updateRace } = setup()
    updateRace({
      ...raceSnapshot({ phase: 'finished', elapsed: 62.5 }),
      result: {
        outcome: 'finished',
        trackId: track.id,
        trackName: track.name,
        playerPlace: 1,
        playerTime: 62.5,
        newRecord: true,
        standings: [
          {
            id: 'player',
            car: 'blue',
            player: true,
            place: 1,
            finishTime: 62.5,
            lap: 3,
          },
        ],
        highScores: [
          {
            time: 62.5,
            car: 'blue',
            difficulty: 'normal',
            recordedAt: 10,
          },
        ],
      },
    })
    updateApp({ ...appSnapshot({ type: 'results' }), paused: true })

    expect(root.querySelector('[data-modal="results"]')?.textContent).toContain(
      'NEW RECORD',
    )
    expect(root.querySelector('[data-result-celebration="victory"]')?.textContent).toContain('GOLD MEDAL')
    expect(root.querySelector('[data-result-celebration="victory"]')?.textContent).toContain('NEW RECORD')
    expect(root.querySelector('[data-results-standings]')?.textContent).toContain(
      '01:02.500',
    )
    requiredElement(root, '[data-action="result-options"]').click()
    requiredElement(root, '.result-options [data-action="change-track"]').click()
    requiredElement(root, '[data-action="close-result-options"]').click()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'open-track-library', purpose: 'race' })
    root.querySelector<HTMLButtonElement>('.modal-header [data-action="results-home"]')?.click()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'go-home' })
    root.querySelector<HTMLButtonElement>('[data-action="retry-race"]')?.click()
    expect(root.querySelector('[data-action="edit-race-track"]')).toBeNull()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'restart-race' })
    const swap = requiredElement(root, '[data-action="swap-car-and-retry"]')
    expect(swap.classList.contains('button-primary')).toBe(true)
    swap.click()
    requiredElement(root, '[data-action="cancel-car-swap"]').click()
    requiredElement(root, '[data-action="swap-car-and-retry"]').click()
    requiredElement(root, '[data-action="car-red"]').click()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'swap-car-and-retry', car: 'red' })
  })

  it('dispatches Abandon Race from pause instead of Home', () => {
    const { root, controller, updateApp } = setup()
    updateApp(appSnapshot({ type: 'pause' }))
    const abandon = root.querySelector<HTMLButtonElement>('[data-action="abandon-race"]')
    expect(abandon?.textContent).toBe('ABANDON RACE')
    abandon?.click()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'abandon-race' })
    expect(controller.dispatch).not.toHaveBeenCalledWith({ type: 'go-home' })
    expect(root.querySelector('[data-action="quit-race"]')).toBeNull()
  })

  it('opens the race car garage from pause and hides the action in locked modes', () => {
    const { root, controller, updateApp, updateRace } = setup()
    const paused = appSnapshot({ type: 'pause' })
    updateApp(paused)
    const garage = requiredElement(root, '[data-action="pause-garage"]')
    expect(garage.textContent).toBe('RETURN TO GARAGE')
    garage.click()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'open-garage', returnTo: 'pause' })
    updateApp({ ...paused, overlay: { type: 'garage', returnTo: 'pause', car: 'blue' } })
    expect(requiredElement(root, '[data-action="garage-race-again"]').textContent).toBe('Retry')
    updateRace({ ...raceSnapshot(), track: { ...track,
      inboxChallengeOrigin: { id: 'message', owner: 'recipient' },
      creatorChallenge: { car: 'blue', laps: 3, time: 10, frames: [] },
    }, setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'ghost' } })
    updateApp(paused)
    expect(root.querySelector('[data-action="pause-garage"]')).not.toBeNull()
    updateApp({ ...paused, overlay: { type: 'none' }, paused: false })
    updateRace({ ...raceSnapshot(), setup: { car: 'blue', difficulty: 'normal', laps: 3, mode: 'boost-practice' } })
    updateApp(paused)
    expect(root.querySelector('[data-action="pause-garage"]')).toBeNull()
  })

  it('shows the exact water result headline', () => {
    const { root, updateApp, updateRace } = setup()
    updateRace({
      ...raceSnapshot({ phase: 'finished' }),
      result: {
        outcome: 'water',
        trackId: track.id,
        trackName: track.name,
        playerPlace: 4,
        playerTime: null,
        newRecord: false,
        standings: [],
        highScores: [],
      },
    })
    updateApp({ ...appSnapshot({ type: 'results' }), paused: true })

    expect(
      root.querySelector('[data-modal="results"] .modal-title')?.textContent,
    ).toBe('SUNK')
  })

  it('fills in late rival times without replacing the medal dialog or its focused action', () => {
    const { root, updateApp, updateRace } = setup()
    const race = raceSnapshot({ phase: 'finished', elapsed: 40 })
    const result = {
      outcome: 'finished' as const, trackId: track.id, trackName: track.name, playerPlace: 1,
      playerTime: 40, newRecord: false, rivalsFinishing: true, highScores: [],
      standings: [
        { id: 'player', car: 'blue' as const, player: true, place: 1, finishTime: 40, lap: 3 },
        { id: 'ai-1', car: 'red' as const, player: false, place: 2, finishTime: null, lap: 2 },
        { id: 'ai-2', car: 'yellow' as const, player: false, place: 3, finishTime: null, lap: 2 },
      ],
    }
    updateRace({ ...race, result })
    updateApp({ ...appSnapshot({ type: 'results' }), paused: true })
    const dialog = requiredElement(root, '[data-modal="results"]')
    const standings = requiredElement(dialog, '[data-results-standings]')
    const retry = requiredElement(dialog, '[data-action="retry-race"]')
    retry.focus()
    expect(standings.textContent).toContain('RACING…')

    const finished = { ...result, standings: result.standings.map((standing) => standing.id === 'ai-1'
      ? { ...standing, finishTime: 42.5, lap: 3 } : standing) }
    updateRace({ ...race, result: finished })
    expect(standings.textContent).toContain('00:42.500')
    expect(standings.textContent).toContain('RACING…')

    updateRace({ ...race, result: { ...finished, rivalsFinishing: false } })
    expect(standings.textContent).toContain('UNFINISHED')
    expect(standings.textContent).not.toContain('RACING…')
    expect(requiredElement(root, '[data-modal="results"]')).toBe(dialog)
    expect(document.activeElement).toBe(retry)
  })
})
