import { describe, expect, it } from 'vitest'
import { RACE_SUN_DEFAULTS, raceSunConfig, raceSunPlacement } from '@/phaser/rendering/raceSun'

describe('experimental race sun', () => {
  it('is opt-in and leaves low graphics quality and night unchanged', () => {
    expect(raceSunConfig('', false, false)).toBeUndefined()
    expect(raceSunConfig('?raceSun=0', false, false)).toBeUndefined()
    expect(raceSunConfig('?raceSun=1', true, false)).toBeUndefined()
    expect(raceSunConfig('?raceSun=1', false, true)).toBeUndefined()
    expect(raceSunConfig('?raceSun=1', false, false)?.intensity).toBe(1.3)
    expect(raceSunConfig('?raceSun=1', false, false)?.ambient).toBe(.5)
    expect(RACE_SUN_DEFAULTS.color).toBe(0xffffff)
  })

  it('allows independent self-shadow comparison', () => {
    expect(raceSunConfig('?raceSun=1', false, false)?.selfShadow).toBe(false)
    expect(raceSunConfig('?raceSun=1&sunSelfShadow=1', false, false)?.selfShadow).toBe(true)
  })

  it('bounds tuning parameters and handles malformed values', () => {
    expect(raceSunConfig('?raceSun=1&sunAngle=90&sunIntensity=99&sunAmbient=-4', false, false))
      .toEqual({ angle: Math.PI / 2, intensity: 4, ambient: .1, selfShadow: false })
    expect(raceSunConfig('?raceSun=1&sunIntensity=NaN&sunAmbient=', false, false)?.ambient).toBe(.5)
  })

  it('anchors the light in world coordinates relative to the track extent', () => {
    const points = [{ x: 1000, y: 1000 }, { x: 3000, y: 1000 }]
    const light = raceSunPlacement(points, Math.PI)
    expect(light.x).toBeCloseTo(-6000)
    expect(light.y).toBeCloseTo(1000)
    expect(light.z).toBeGreaterThan(0)
    expect(light.radius).toBeGreaterThan(9000)
    expect(raceSunPlacement(points.map(p => ({ x: p.x + 100, y: p.y - 200 })), Math.PI))
      .toEqual({ ...light, x: light.x + 100, y: light.y - 200 })
  })
})
