// @vitest-environment jsdom
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { bindSeekerTap } from '@/phaser/input/seekerTap'

function setup() {
  const canvas = document.createElement('canvas')
  const hit = { target: 1, point: { x: 22, y: -68 } }
  const pick = vi.fn((event: PointerEvent) => event.clientX === 100 ? hit : undefined)
  const submit = vi.fn()
  const dispose = bindSeekerTap(canvas, pick, submit)
  onTestFinished(dispose)
  function pointer(type: string, x = 100, time = 10, id = 3, button = 0) {
    const event = new PointerEvent(type, { pointerId: id, clientX: x, clientY: 120, button })
    Object.defineProperty(event, 'timeStamp', { value: time })
    const surface = type === 'pointerdown' || type === 'lostpointercapture' ? canvas : window
    surface.dispatchEvent(event)
  }
  return { hit, pick, submit, pointer, dispose }
}

describe('Hide & Ride seeker input', () => {
  it('uses the pressed frame once, tolerating small finger movement and an unrelated release', () => {
    const { hit, pick, submit, pointer } = setup()
    pointer('pointerdown')
    pointer('pointerup', 100, 15, 4)
    expect(submit).not.toHaveBeenCalled()
    pointer('pointerup', 105, 90)
    pointer('pointerup', 105, 92)
    expect(pick).toHaveBeenCalledOnce()
    expect(submit.mock.calls).toEqual([[hit]])
  })

  it('ignores drags even if they return to the car, holds, misses and secondary buttons', () => {
    const { pointer, submit } = setup()
    pointer('pointerdown')
    pointer('pointermove', 125)
    pointer('pointerup')
    pointer('pointerdown')
    pointer('pointerup', 120)
    pointer('pointerdown')
    pointer('pointerup', 100, 425)
    pointer('pointerdown', 101)
    pointer('pointerup')
    pointer('pointerdown', 100, 10, 3, 2)
    pointer('pointerup')
    expect(submit).not.toHaveBeenCalled()
  })

  it('discards interrupted touches and removes listeners on scene exit', () => {
    const { pointer, pick, submit, dispose } = setup()
    for (const type of ['pointercancel', 'lostpointercapture']) {
      pointer('pointerdown')
      pointer(type)
      pointer('pointerup')
    }
    pointer('pointerdown')
    window.dispatchEvent(new Event('blur'))
    pointer('pointerup')
    pointer('pointerdown')
    dispose()
    pointer('pointerup')
    pointer('pointerdown')
    expect(pick).toHaveBeenCalledTimes(4)
    expect(submit).not.toHaveBeenCalled()
  })
})
