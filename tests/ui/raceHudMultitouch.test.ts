// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { RaceInputController } from '@/phaser/input/raceInput'
import { DEFAULT_PREFERENCES } from '@/infrastructure/storage/preferencesRepository'
import { bindRaceHudControls, createRaceHudControls } from '@/ui/screens/raceHudControls'

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})

function fixture() {
  const controls = new RaceInputController()
  const view = createRaceHudControls({ ...DEFAULT_PREFERENCES, pedalMode: 'manual', steeringLayout: 'buttons' }, () => undefined)
  document.body.append(view.element)
  const binding = bindRaceHudControls(view, controls, () => 1)
  cleanups.push(() => binding.destroy())
  return { controls, view }
}

function touch(target: EventTarget, type: string, id: number): void {
  target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch',
  }))
}

describe('race HUD multitouch buttons', () => {
  it('preserves held pedals and restores the previous direction when steering overlaps', () => {
    const { controls, view } = fixture()
    touch(view.left, 'pointerdown', 1)
    touch(view.throttle, 'pointerdown', 2)
    touch(view.brake, 'pointerdown', 3)
    touch(view.right, 'pointerdown', 4)
    touch(view.boost, 'pointerdown', 5)
    expect(controls.snapshot()).toEqual({ steering: 1, throttle: 1, braking: true })
    expect(controls.consumeBoostRequest()).toBe(true)
    expect(controls.consumeBoostRequest()).toBe(false)
    expect(view.right.classList.contains('pressed')).toBe(true)
    expect(view.left.classList.contains('pressed')).toBe(false)

    touch(window, 'pointercancel', 4)
    expect(controls.snapshot()).toEqual({ steering: -1, throttle: 1, braking: true })
    expect(view.left.classList.contains('pressed')).toBe(true)
    touch(window, 'pointerup', 2)
    expect(controls.snapshot()).toEqual({ steering: -1, throttle: 0, braking: true })
    expect(view.throttle.classList.contains('pressed')).toBe(false)
    touch(window, 'pointerup', 5)
    touch(window, 'pointercancel', 3)
    touch(window, 'pointerup', 1)
    expect(controls.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
    expect(controls.consumeBoostRequest()).toBe(false)
  })

  it('ignores stale releases after reset while accepting fresh touches', () => {
    const { controls, view } = fixture()
    touch(view.right, 'pointerdown', 11)
    touch(view.throttle, 'pointerdown', 12)
    touch(view.boost, 'pointerdown', 13)
    controls.reset()
    expect(controls.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
    expect(controls.consumeBoostRequest()).toBe(false)
    expect(view.right.classList.contains('pressed')).toBe(false)
    expect(view.throttle.classList.contains('pressed')).toBe(false)

    touch(view.brake, 'pointerdown', 14)
    touch(window, 'pointerup', 11)
    touch(window, 'pointercancel', 12)
    touch(window, 'pointerup', 13)
    expect(controls.snapshot()).toEqual({ steering: 0, throttle: 0, braking: true })
    touch(view.boost, 'pointerdown', 15)
    expect(controls.consumeBoostRequest()).toBe(true)
    touch(window, 'pointerup', 14)
    touch(window, 'pointerup', 15)
    expect(controls.snapshot()).toEqual({ steering: 0, throttle: 0, braking: false })
  })
})
