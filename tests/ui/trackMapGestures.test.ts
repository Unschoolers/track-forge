// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachTrackMapGestures } from '@/ui/components/trackMapGestures'

const ORIGINAL = '0 0 100 200'
const SVG_NS = 'http://www.w3.org/2000/svg'

function pointer(target: Element, type: string, id: number, x: number, y: number): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: id })
  target.dispatchEvent(event)
  return event
}

function wheel(svg: SVGSVGElement, factor: number, x = 250, y = 150): WheelEvent {
  const event = new WheelEvent('wheel', { deltaY: -Math.log(factor) / .002, bubbles: true, cancelable: true, clientX: x, clientY: y })
  svg.dispatchEvent(event)
  return event
}

function fixture() {
  const stage = document.createElement('div')
  const svg = document.createElementNS(SVG_NS, 'svg')
  const control = document.createElement('button')
  svg.setAttribute('viewBox', ORIGINAL)
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  stage.append(svg, control)
  const captures = new Set<number>()
  Object.assign(stage, {
    setPointerCapture: (id: number) => captures.add(id),
    hasPointerCapture: (id: number) => captures.has(id),
    releasePointerCapture: (id: number) => captures.delete(id),
  })
  const rect = vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 30, 400, 200))
  const changed = vi.fn()
  const gestures = attachTrackMapGestures(svg, stage, changed)
  const read = () => svg.getAttribute('viewBox')?.split(' ').map(Number) ?? []
  return { stage, svg, control, captures, changed, gestures, rect, read }
}

function expectBox(read: () => number[], expected: readonly number[]): void {
  const values = read()
  expect(values).toHaveLength(expected.length)
  for (const [index, value] of expected.entries()) expect(values[index]).toBeCloseTo(value)
}

afterEach(() => { vi.unstubAllGlobals() })

describe('track map gestures', () => {
  it('leaves an invalid map static instead of blocking race setup', () => {
    const stage = document.createElement('div')
    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('viewBox', '0 0 0 0')
    const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gestures = attachTrackMapGestures(svg, stage)
    expect(wheel(svg, 2).defaultPrevented).toBe(false)
    expect(svg.getAttribute('viewBox')).toBe('0 0 0 0')
    expect(diagnostic).toHaveBeenCalledOnce()
    diagnostic.mockRestore()
    gestures.destroy()
  })

  it('fits a tall SVG in a wide viewport, zooms around the actual cursor and resets exactly', () => {
    const { svg, gestures, changed, read } = fixture()
    expect(svg.getAttribute('viewBox')).toBe(ORIGINAL)
    expect(wheel(svg, 2).defaultPrevented).toBe(true)
    expectBox(read, [-35, 60, 200, 100])
    expect(svg.getAttribute('preserveAspectRatio')).toBe('xMidYMid meet')
    expect(changed).toHaveBeenCalledWith(true)
    gestures.reset()
    expect(svg.getAttribute('viewBox')).toBe(ORIGINAL)
    expect(changed).toHaveBeenLastCalledWith(false)
    gestures.destroy()
  })

  it('anchors wheel zoom inside the shared padded SVG drawing area', () => {
    const { svg, gestures, read } = fixture()
    const style = document.createElement('div').style
    Object.assign(style, { paddingLeft: '20px', paddingRight: '20px', paddingTop: '10px', paddingBottom: '10px' })
    vi.stubGlobal('getComputedStyle', () => style)
    try {
      wheel(svg, 2)
      expectBox(read, [-100 / 3, 550 / 9, 200, 100])
    } finally {
      gestures.destroy()
    }
  })

  it('captures only map pointers, drags the zoomed map and bounds offsets away from empty space', () => {
    const { stage, svg, control, captures, gestures, read } = fixture()
    wheel(svg, 2)
    expect(pointer(control, 'pointerdown', 1, 250, 150).defaultPrevented).toBe(false)
    expect(captures.size).toBe(0)
    expect(pointer(svg, 'pointerdown', 2, 250, 150).defaultPrevented).toBe(true)
    expect(captures.has(2)).toBe(true)
    pointer(stage, 'pointermove', 2, 270, 170)
    expectBox(read, [-45, 50, 200, 100])
    pointer(stage, 'pointermove', 2, 10000, 10000)
    expectBox(read, [-100, 0, 200, 100])
    pointer(stage, 'pointermove', 2, -10000, -10000)
    expectBox(read, [0, 100, 200, 100])
    gestures.destroy()
    expect(captures.size).toBe(0)
  })

  it('pinches around moving fingers and rebases the remaining finger without jumping', () => {
    const { stage, svg, gestures, read } = fixture()
    pointer(svg, 'pointerdown', 1, 180, 100)
    pointer(svg, 'pointerdown', 2, 220, 100)
    pointer(stage, 'pointermove', 2, 260, 100)
    expectBox(read, [-70, 35, 200, 100])
    pointer(stage, 'pointerup', 2, 260, 100)
    pointer(stage, 'pointermove', 1, 180, 100)
    expectBox(read, [-70, 35, 200, 100])
    pointer(stage, 'pointermove', 1, 160, 100)
    expectBox(read, [-60, 35, 200, 100])
    gestures.destroy()
  })

  it('clamps zoom, supports keyboard panning and restores the entire map on fit', () => {
    const { svg, gestures, changed, read } = fixture()
    wheel(svg, 100)
    const [, , width, height] = read()
    expect(width).toBeCloseTo(100)
    expect(height).toBeCloseTo(50)
    const before = read()
    expect(svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }))).toBe(false)
    expect(read()[1]).not.toBe(before[1])
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: '0', cancelable: true }))
    expect(svg.getAttribute('viewBox')).toBe(ORIGINAL)
    wheel(svg, .1)
    expect(svg.getAttribute('viewBox')).toBe(ORIGINAL)
    expect(changed.mock.calls).toEqual([[true], [false]])
    gestures.destroy()
  })

  it('restores the camera on gesture cancellation and removes all listeners on destroy', () => {
    const { stage, svg, gestures, captures, read } = fixture()
    wheel(svg, 2)
    const before = read()
    pointer(svg, 'pointerdown', 1, 200, 100)
    pointer(stage, 'pointermove', 1, 230, 130)
    expect(read()).not.toEqual(before)
    pointer(stage, 'pointercancel', 1, 230, 130)
    expect(read()).toEqual(before)
    expect(captures.size).toBe(0)
    gestures.destroy()
    expect(svg.getAttribute('viewBox')).toBe(ORIGINAL)
    expect(wheel(svg, 2).defaultPrevented).toBe(false)
    expect(pointer(svg, 'pointerdown', 2, 200, 100).defaultPrevented).toBe(false)
    expect(read()).toEqual([0, 0, 100, 200])
  })

  it('fits again after resizing, without treating a hidden preview as a resize', () => {
    const disconnect = vi.fn()
    const callbacks: (() => void)[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { callbacks.push(callback) }
      observe() {}
      disconnect() { disconnect() }
    })
    const { svg, gestures, rect } = fixture()
    wheel(svg, 2)
    const zoomed = svg.getAttribute('viewBox')
    rect.mockReturnValue(new DOMRect(20, 30, 0, 0))
    callbacks[0]?.()
    expect(svg.getAttribute('viewBox')).toBe(zoomed)
    rect.mockReturnValue(new DOMRect(20, 30, 200, 400))
    callbacks[0]?.()
    expect(svg.getAttribute('viewBox')).toBe(ORIGINAL)
    gestures.destroy()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
