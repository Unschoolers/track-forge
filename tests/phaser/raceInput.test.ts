import { describe, expect, it } from 'vitest'
import { DEFAULT_BINDINGS, type DriverBindings } from '@/application/controls/driverBindings'
import { RaceInputController, inputForPedals } from '@/phaser/input/raceInput'
import { racePedalMode } from '@/application/race/pedalMode'
import { steeringFromDrag } from '@/phaser/input/racePointer'

function gamepadSample(steering: number, values: Record<number, number> = {}): Pick<Gamepad, 'axes' | 'buttons'> {
  return {
    axes: [steering],
    buttons: Array.from({ length: 16 }, (_, index) => {
      const value = values[index] ?? 0
      return { value, touched: value > 0, pressed: value >= 0.5 }
    }),
  }
}

describe('RaceInputController', () => {
  it('applies the selected pedal preference', () => {
    const input = new RaceInputController().snapshot()
    expect(inputForPedals(input, 'auto').throttle).toBe(1)
    expect(inputForPedals(input, undefined).throttle).toBe(1)
    expect(inputForPedals(input, 'manual').throttle).toBe(0)
  })

  it('keeps Hide & Ride at rest until Gas is pressed even with auto acceleration saved', () => {
    const controls = new RaceInputController()
    const pedals = racePedalMode('auto', 'hide')
    expect(inputForPedals(controls.snapshot(), pedals).throttle).toBe(0)
    controls.beginThrottle(1)
    expect(inputForPedals(controls.snapshot(), pedals).throttle).toBe(1)
    controls.reset()
    expect(inputForPedals(controls.snapshot(), pedals).throttle).toBe(0)
    expect(racePedalMode(undefined, 'hide')).toBe('manual')
    expect(racePedalMode('auto', 'potato')).toBe('auto')
    expect(racePedalMode('auto', undefined)).toBe('auto')
    expect(racePedalMode('manual', undefined)).toBe('manual')
  })

  it('holds throttle independently across keys and multiple pointers', () => {
    const input = new RaceInputController()
    expect(input.snapshot().throttle).toBe(0)
    input.setKeyboard('w', true)
    input.setKeyboard('ArrowUp', true)
    input.setKeyboard('w', false)
    expect(input.snapshot().throttle).toBe(1)
    input.beginSteering(1, -0.5)
    input.beginThrottle(2)
    input.beginThrottle(3)
    input.beginBrake(4)
    input.setKeyboard('ArrowUp', false)
    input.endPointer(2)
    expect(input.snapshot()).toEqual({ steering: -0.5, throttle: 1, braking: true })
    input.endPointer(3)
    expect(input.snapshot()).toEqual({ steering: -0.5, throttle: 0, braking: true })
    input.reset()
    expect(input.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
  })

  it('restores held button and keyboard directions independently of pedals', () => {
    const input = new RaceInputController()
    input.setKeyboard('a', true)
    input.beginSteeringButton(1, 1)
    input.beginBrake(2)
    input.beginThrottle(3)
    input.beginSteeringButton(4, -1)
    expect(input.snapshot()).toEqual({ steering: -1, throttle: 1, braking: true })
    input.endPointer(4)
    expect(input.snapshot().steering).toBe(1)
    input.endPointer(1)
    expect(input.snapshot()).toEqual({ steering: -1, throttle: 1, braking: true })
    input.reset()
    expect(input.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
  })

  it('gives precise corrections near center and a progressively stronger turn through 88px', () => {
    expect(steeringFromDrag(0)).toBe(0)
    expect(steeringFromDrag(7)).toBe(0)
    expect(steeringFromDrag(8)).toBeGreaterThan(0)
    expect(steeringFromDrag(24)).toBeCloseTo(.082, 3)
    expect(steeringFromDrag(48)).toBeCloseTo(.336, 3)
    expect(steeringFromDrag(72)).toBeCloseTo(.703, 3)
    expect(steeringFromDrag(87)).toBeLessThan(1)
    expect(steeringFromDrag(88)).toBe(1)
    expect(steeringFromDrag(-48)).toBeCloseTo(-steeringFromDrag(48))
    expect(steeringFromDrag(-88)).toBe(-1)
    expect(steeringFromDrag(-200)).toBe(-1)
    expect(steeringFromDrag(Number.NaN)).toBe(0)
  })

  it('restores a still-held direction after releasing the opposite key', () => {
    const input = new RaceInputController()
    input.setKeyboard('a', true)
    input.setKeyboard('d', true)
    expect(input.snapshot().steering).toBe(1)
    input.setKeyboard('d', false)
    expect(input.snapshot().steering).toBe(-1)
    input.setKeyboard('a', false)
    expect(input.snapshot().steering).toBe(0)
  })

  it('maps keyboard controls to the same normalized driver input', () => {
    const input = new RaceInputController()
    input.setKeyboard('ArrowLeft', true)
    input.setKeyboard(' ', true)
    expect(input.snapshot()).toEqual({
      steering: -1,
      throttle: 0,
      braking: true,
    })
    input.setKeyboard('ArrowLeft', false)
    input.setKeyboard(' ', false)
    expect(input.snapshot()).toMatchObject({ steering: 0, braking: false })
  })

  it('brakes only for an explicit brake pointer, even with two steering touches', () => {
    const input = new RaceInputController()
    input.beginSteering(1, 0.75)
    input.beginSteering(2, -0.25)
    expect(input.snapshot()).toMatchObject({ steering: 0.75, braking: false })
    input.endPointer(2)
    input.beginBrake(3)
    expect(input.snapshot().braking).toBe(true)
    input.reset()
    expect(input.snapshot()).toEqual({
      steering: 0,
      throttle: 0,
      braking: false,
    })
  })

  it('hands steering to the oldest remaining finger at its latest position', () => {
    const input = new RaceInputController()
    input.beginSteering(4, 0)
    input.updateSteering(4, -0.4)
    input.beginSteering(5, 0)
    input.beginSteering(6, 0)
    input.updateSteering(5, 0.6)
    input.updateSteering(6, -0.8)
    expect(input.snapshot().steering).toBe(-0.4)
    input.endPointer(4)
    expect(input.snapshot().steering).toBe(0.6)
    input.endPointer(5)
    expect(input.snapshot().steering).toBe(-0.8)
    input.endPointer(6)
    expect(input.snapshot().steering).toBe(0)
  })

  it('keeps a new steering touch neutral while a keyboard direction is held', () => {
    const input = new RaceInputController()
    input.setKeyboard('ArrowRight', true)
    input.beginSteering(1, 0)
    expect(input.snapshot().steering).toBe(0)
    input.endPointer(1)
    expect(input.snapshot().steering).toBe(1)
  })

  it('updates only the active steering pointer and releases controls safely', () => {
    const input = new RaceInputController()
    input.beginSteering(4, -0.4)
    input.updateSteering(99, 1)
    expect(input.snapshot().steering).toBe(-0.4)
    input.updateSteering(4, 0.6)
    expect(input.snapshot().steering).toBe(0.6)
    input.endPointer(4)
    expect(input.snapshot().steering).toBe(0)
  })

  it.each([-1, -0.4, 0.4, 1])('holds steering %s until release, then immediately centers without releasing pedals', angle => {
    const input = new RaceInputController()
    input.beginSteering(1, angle)
    expect(input.snapshot()).toEqual({ steering: angle, braking: false, throttle: 0 })
    input.beginBrake(2)
    input.beginThrottle(3)
    expect(input.snapshot()).toEqual({ steering: angle, braking: true, throttle: 1 })
    input.endPointer(1)
    expect(input.snapshot()).toEqual({ steering: 0, braking: true, throttle: 1 })
  })

  it('starts every new drag at neutral and never restores previous steering on release or reset', () => {
    const input = new RaceInputController()
    input.beginSteering(1, -1)
    input.endPointer(1)
    expect(input.snapshot().steering).toBe(0)
    input.beginSteering(2, 0)
    expect(input.snapshot().steering).toBe(0)
    input.updateSteering(2, 0.4)
    input.endPointer(2)
    input.setKeyboard('d', true)
    expect(input.snapshot().steering).toBe(1)
    input.setKeyboard('d', false)
    expect(input.snapshot().steering).toBe(0)
    input.beginSteering(3, 1)
    input.reset()
    expect(input.snapshot().steering).toBe(0)
  })

  it('queues one deliberate boost edge until the simulation consumes it', () => {
    const input = new RaceInputController()
    input.beginBoost(10)
    input.beginBoost(10)
    expect(input.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
    expect(input.consumeBoostRequest()).toBe(true)
    expect(input.consumeBoostRequest()).toBe(false)
    input.endPointer(10)
    input.beginBoost(11)
    expect(input.consumeBoostRequest()).toBe(true)
  })

  it('treats Shift as a one-shot boost press and clears pending presses on reset', () => {
    const input = new RaceInputController()
    input.setKeyboard('Shift', true)
    input.setKeyboard('Shift', true)
    expect(input.consumeBoostRequest()).toBe(true)
    expect(input.consumeBoostRequest()).toBe(false)
    input.setKeyboard('Shift', false)
    input.setKeyboard('Shift', true)
    input.reset()
    expect(input.consumeBoostRequest()).toBe(false)
  })

  it('uses the current key bindings for steering, pedals, boost, recover, and pause', () => {
    const bindings: DriverBindings = {
      ...DEFAULT_BINDINGS,
      keyboard: { left: ['j', 'arrowleft'], right: ['l', 'arrowright'], throttle: ['i', 'arrowup'],
        brake: ['k', 's', 'arrowdown'], recover: ['e'], boost: ['u'], pause: ['p'] },
    }
    const input = new RaceInputController(() => bindings)
    const actions: string[] = []
    input.onDriverAction(action => actions.push(action))
    for (const key of ['a', 'w', ' ', 'r', 'Shift', 'Escape']) expect(input.setKeyboard(key, true)).toBe(false)
    for (const key of ['J', 'I', 'K', 'U', 'E', 'P']) expect(input.setKeyboard(key, true)).toBe(true)
    expect(input.snapshot()).toEqual({ steering: -1, throttle: 1, braking: true })
    input.setKeyboard('L', true)
    expect(input.snapshot().steering).toBe(1)
    input.setKeyboard('p', true)
    expect(actions).toEqual(['recover', 'pause'])
    expect(input.consumeBoostRequest()).toBe(true)
    expect(input.consumeBoostRequest()).toBe(false)
  })

  it('releases the original input if a modifier or binding changes before keyup', () => {
    let bindings: DriverBindings = { ...DEFAULT_BINDINGS, keyboard: { ...DEFAULT_BINDINGS.keyboard, brake: ['?', 's', 'arrowdown'] } }
    const input = new RaceInputController(() => bindings)
    input.setKeyboard('?', true, false, 'Slash')
    expect(input.snapshot().braking).toBe(true)
    input.setKeyboard('/', false, false, 'Slash')
    expect(input.snapshot().braking).toBe(false)
    input.setKeyboard('w', true)
    bindings = { ...bindings, keyboard: { ...bindings.keyboard, throttle: ['i', 'arrowup'] } }
    input.setKeyboard('w', false)
    expect(input.snapshot().throttle).toBe(0)
  })

  it('applies the steering deadzone, rounds analog inputs, and gives directional buttons priority', () => {
    const input = new RaceInputController()
    const { brake, throttle, left, right } = DEFAULT_BINDINGS.gamepad
    input.setGamepad(gamepadSample(-0.14), undefined)
    expect(input.snapshot().steering).toBe(0)
    input.setGamepad(gamepadSample(0.57, { [throttle]: 0.347, [brake]: 0.5 }), undefined)
    expect(input.snapshot()).toEqual({ steering: 0.5, throttle: 0.35, braking: true })
    input.setGamepad(gamepadSample(-1), undefined)
    expect(input.snapshot().steering).toBe(-1)
    input.setGamepad(gamepadSample(-1, { [right]: 1 }), undefined)
    expect(input.snapshot().steering).toBe(1)
    input.setGamepad(gamepadSample(-1, { [left]: 1, [right]: 1 }), undefined)
    expect(input.snapshot().steering).toBe(0)
    input.setGamepad(gamepadSample(Number.NaN, { [throttle]: Number.NaN }), undefined)
    expect(input.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
  })

  it('uses remapped gamepad buttons and activates each action from its press edge', () => {
    const gamepad = { left: 4, right: 5, throttle: 0, brake: 1, recover: 6, boost: 7, pause: 8 }
    const input = new RaceInputController(() => ({ ...DEFAULT_BINDINGS, gamepad }))
    const actions: string[] = []
    const unbind = input.onDriverAction(action => actions.push(action))
    const pad = gamepadSample(0, { 0: 0.71, 1: 1, 4: 1, 6: 1, 7: 1, 8: 1 })
    input.setGamepad(pad, undefined)
    expect(input.snapshot()).toEqual({ steering: -1, throttle: 0.71, braking: true })
    expect(input.consumeBoostRequest()).toBe(false)
    expect(actions).toEqual([])
    input.setGamepad(pad, gamepad.boost)
    expect(input.consumeBoostRequest()).toBe(true)
    input.setGamepad(pad, gamepad.recover)
    input.setGamepad(pad, gamepad.pause)
    input.setGamepad(pad, undefined)
    expect(input.consumeBoostRequest()).toBe(false)
    expect(actions).toEqual(['recover', 'pause'])
    unbind()
    input.setGamepad(pad, gamepad.pause)
    expect(actions).toHaveLength(2)
  })

  it('clears gamepad state and its boost edge independently of keyboard and touch', () => {
    const input = new RaceInputController()
    const { boost, throttle } = DEFAULT_BINDINGS.gamepad
    const pad = gamepadSample(-1, { [throttle]: 1 })
    input.setGamepad(pad, boost)
    input.setKeyboard('d', true)
    input.beginBrake(1)
    expect(input.snapshot()).toEqual({ steering: 1, throttle: 1, braking: true })
    input.beginSteering(2, 0)
    expect(input.snapshot().steering).toBe(0)
    input.setGamepad(undefined, undefined)
    input.endPointer(2)
    expect(input.snapshot()).toEqual({ steering: 1, throttle: 0, braking: true })
    expect(input.consumeBoostRequest()).toBe(false)
    input.beginBoost(3)
    input.setGamepad(pad, boost)
    input.setGamepad(undefined, undefined)
    expect(input.consumeBoostRequest()).toBe(true)
    input.setGamepad(pad, boost)
    input.reset()
    expect(input.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
    expect(input.consumeBoostRequest()).toBe(false)
  })
})
