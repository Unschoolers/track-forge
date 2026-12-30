import { describe, expect, it } from 'vitest'
import { targetRadius } from '@/domain/playground/model'
import { IMPACT_MS, LANDING_MS, landingCamera, landingFocus } from '@/phaser/camera/landingCamera'

const start = { x: -45, y: 155, zoom: .72, rotation: -Math.PI / 2 }
const mobile = { width: 360, height: 780 }
const target = { x: 140.01, y: -58.07 }

describe('Precision Jump camera', () => {
  it('holds the landing, pushes in and settles at five seconds', () => {
    const focus = landingFocus(target, target)
    const frame = (ms: number) => landingCamera(start, focus, mobile, ms, false)
    expect(frame(0)).toEqual(start)
    expect(frame(IMPACT_MS)).toEqual(start)
    expect(frame(2000).zoom).toBeGreaterThan(start.zoom)
    expect(frame(2400).zoom).toBeGreaterThan(frame(5000).zoom)
    expect(frame(5000).zoom).toBeGreaterThan(start.zoom)
    expect(frame(5300)).toEqual(frame(5000))
    expect(LANDING_MS).toBe(5000)
  })

  it.each([
    { width: 320, height: 568, scale: .5, dx: 0, dy: 0 },
    { width: 568, height: 320, scale: 1, dx: 80, dy: 0 },
    { width: 844, height: 390, scale: 1.5, dx: 90, dy: -70 },
    { width: 900, height: 1600, scale: 1, dx: -720, dy: 470 },
    { width: 1280, height: 720, scale: 1.5, dx: -190, dy: -360 },
  ])('keeps the rim and landing in view at $width × $height', ({ width, height, scale, dx, dy }) => {
    const ring = { ...target, scale }
    const dot = { x: ring.x + dx, y: ring.y + dy }
    const focus = landingFocus(ring, dot)
    const view = landingCamera(start, focus, { width, height }, LANDING_MS, false)
    const cos = Math.cos(view.rotation)
    const sin = Math.sin(view.rotation)
    for (const [point, pad] of [[dot, 10], [ring, targetRadius(ring) * view.zoom]] as const) {
      const x = (point.x - view.x) * view.zoom
      const y = (point.y - view.y) * view.zoom
      expect(Math.abs(x * cos - y * sin) + pad).toBeLessThan(width / 2)
      const screenY = height / 2 + x * sin + y * cos
      expect(screenY - pad).toBeGreaterThan(84)
      expect(screenY + pad).toBeLessThan(height)
    }
  })

  it('keeps reduced motion static with no rotation and reframes on resize', () => {
    const focus = landingFocus(target, target)
    const initial = landingCamera(start, focus, mobile, 0, true)
    expect(initial.rotation).toBe(start.rotation)
    expect(landingCamera(start, focus, mobile, LANDING_MS, true)).toEqual(initial)
    expect(landingCamera(start, focus, { width: 780, height: 360 }, LANDING_MS, true).zoom).toBeLessThan(initial.zoom)
  })
})
