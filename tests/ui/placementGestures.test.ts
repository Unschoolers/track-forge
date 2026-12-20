// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_CARD_FRAMING, type CardFraming } from '@/domain/progression/seasonCardFraming'
import { attachCardGestures } from '@/ui/components/placementGestures'

function pointer(target: Element, type: string, id: number, x: number, y: number): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: id })
  target.dispatchEvent(event)
  return event
}

function fixture() {
  const stage = document.createElement('div')
  const artwork = document.createElement('img')
  const button = document.createElement('button')
  stage.append(artwork, button)
  const captures = new Set<number>()
  Object.assign(stage, {
    setPointerCapture: (id: number) => captures.add(id),
    hasPointerCapture: (id: number) => captures.has(id),
    releasePointerCapture: (id: number) => captures.delete(id),
  })
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 200, 400))
  let value: CardFraming = DEFAULT_CARD_FRAMING
  let enabled = true
  const preview = vi.fn((next: CardFraming) => { value = next })
  const dispose = attachCardGestures(stage, () => value, preview, () => enabled)
  return { stage, artwork, button, captures, preview, dispose, read: () => value, enable: (next: boolean) => { enabled = next } }
}

describe('card placement gestures', () => {
  it('pans from anywhere on the stage and bounds offsets', () => {
    const { stage, artwork, button, captures, read, preview, enable, dispose } = fixture()
    pointer(button, 'pointerdown', 1, 30, 50)
    pointer(stage, 'pointermove', 1, 50, 90)
    expect(preview).not.toHaveBeenCalled()
    enable(false)
    pointer(artwork, 'pointerdown', 2, 30, 50)
    expect(captures.size).toBe(0)
    enable(true)
    expect(pointer(stage, 'pointerdown', 3, 30, 50).defaultPrevented).toBe(true)
    expect(captures.has(3)).toBe(true)
    pointer(stage, 'pointermove', 3, 70, 90)
    expect(read()).toEqual({ x: .2, y: .1, scale: 1 })
    pointer(stage, 'pointermove', 3, 500, -500)
    expect(read()).toEqual({ x: .5, y: -.5, scale: 1 })
    pointer(stage, 'pointerup', 3, 500, -500)
    dispose()
  })

  it('pinches around the fingers and rebases the remaining pointer without a jump', () => {
    const { stage, read, dispose } = fixture()
    pointer(stage, 'pointerdown', 1, 100, 200)
    pointer(stage, 'pointerdown', 2, 140, 200)
    pointer(stage, 'pointermove', 2, 160, 200)
    expect(read().scale).toBeCloseTo(1.5)
    expect(read().x).toBeCloseTo(.05)
    expect(read().y).toBeCloseTo(.0375)
    pointer(stage, 'pointerup', 2, 160, 200)
    const before = read()
    pointer(stage, 'pointermove', 1, 100, 200)
    expect(read()).toEqual(before)
    pointer(stage, 'pointermove', 1, 110, 220)
    expect(read().x).toBeCloseTo(before.x + .05)
    expect(read().y).toBeCloseTo(before.y + .05)
    dispose()
  })

  it('clamps pinch scale when fingers meet or spread beyond the limit', () => {
    const { stage, read, dispose } = fixture()
    pointer(stage, 'pointerdown', 1, 100, 200)
    pointer(stage, 'pointerdown', 2, 140, 200)
    pointer(stage, 'pointermove', 2, 100, 200)
    expect(read().scale).toBe(.5)
    pointer(stage, 'pointermove', 2, 300, 200)
    expect(read().scale).toBe(1.75)
    dispose()
  })

  it('restores the entire gesture on capture loss or cancellation and detaches listeners', () => {
    const { stage, read, preview, dispose, captures } = fixture()
    pointer(stage, 'pointerdown', 1, 100, 200)
    pointer(stage, 'pointermove', 1, 120, 220)
    pointer(stage, 'pointerdown', 2, 150, 220)
    pointer(stage, 'pointermove', 2, 200, 220)
    pointer(stage, 'lostpointercapture', 2, 200, 220)
    expect(read()).toEqual(DEFAULT_CARD_FRAMING)
    expect(captures.size).toBe(0)
    pointer(stage, 'pointerdown', 3, 100, 200)
    pointer(stage, 'pointermove', 3, 120, 220)
    pointer(stage, 'pointercancel', 3, 120, 220)
    expect(read()).toEqual(DEFAULT_CARD_FRAMING)
    dispose()
    const calls = preview.mock.calls.length
    pointer(stage, 'pointerdown', 4, 100, 200)
    pointer(stage, 'pointermove', 4, 120, 220)
    expect(preview).toHaveBeenCalledTimes(calls)
  })
})
