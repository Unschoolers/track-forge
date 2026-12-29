import { describe, expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { RaceSun, RACE_SUN_DEFAULTS, raceSunConfig, raceSunPlacement } from '@/phaser/rendering/raceSun'
import { VEHICLE_NORMAL_MAPS } from '@/presentation/vehicleBitmapArt'

describe('race sun', () => {
  it('enables daytime lighting without any flag and leaves low quality and night unchanged', () => {
    expect(raceSunConfig('', true, false)).toBeUndefined()
    expect(raceSunConfig('', false, true)).toBeUndefined()
    expect(raceSunConfig('', false, false)?.intensity).toBe(1.3)
    expect(raceSunConfig('', false, false)?.ambient).toBe(.5)
    expect(raceSunConfig('?raceSun=0', false, false)).toEqual(raceSunConfig('', false, false))
    expect(raceSunConfig('?qa&raceSun=0', false, false)).toBeUndefined()
    expect(raceSunConfig('?qa&raceSun=1', true, false)).toBeUndefined()
    expect(raceSunConfig('?qa&raceSun=1', false, true)).toBeUndefined()
    expect(RACE_SUN_DEFAULTS.color).toBe(0xffffff)
  })

  it('preloads exactly the registered stock and bundled normal maps, including Sleigh', () => {
    const image = vi.fn()
    const scene = { textures: { exists: () => false }, load: { image } }
    const sun = new RaceSun(scene as unknown as Phaser.Scene, 'grass',
      { angle: 0, intensity: 1, ambient: .5, selfShadow: false })
    sun.preload()
    expect(new Set(VEHICLE_NORMAL_MAPS.map(map => map.key))).toEqual(new Set([
      'blue', 'red', 'green', 'yellow', 'vintage', 'green:monster-truck', 'green:santas-sleigh',
    ]))
    for (const normal of VEHICLE_NORMAL_MAPS) {
      expect(image).toHaveBeenCalledWith(`race-sun-normal-${normal.key}`, normal.url)
    }
    expect(image).toHaveBeenCalledTimes(VEHICLE_NORMAL_MAPS.length + 1)
  })

  it('allows independent self-shadow comparison', () => {
    expect(raceSunConfig('?raceSun=1', false, false)?.selfShadow).toBe(false)
    expect(raceSunConfig('?qa&raceSun=1&sunSelfShadow=1', false, false)?.selfShadow).toBe(true)
  })

  it('allows local play without a missing normal map and keeps strict preview validation', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const enable = vi.fn()
    const scene = {
      textures: { exists: (key: string) => key !== 'race-sun-normal-ground' },
      load: { image: vi.fn() }, lights: { enable },
    }
    const sun = new RaceSun(scene as unknown as Phaser.Scene, 'grass', { ...RACE_SUN_DEFAULTS, selfShadow: false })
    try {
      sun.preload()
      expect(sun.startIfReady([])).toBeUndefined()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('race-sun-normal-ground'))
      expect(enable).not.toHaveBeenCalled()
      expect(() => sun.start([])).toThrow('Missing race sun normal map')
    } finally {
      warn.mockRestore()
    }
  })

  it('bounds tuning parameters and handles malformed values', () => {
    expect(raceSunConfig('?qa&raceSun=1&sunAngle=90&sunIntensity=99&sunAmbient=-4', false, false))
      .toEqual({ angle: Math.PI / 2, intensity: 4, ambient: .1, selfShadow: false })
    expect(raceSunConfig('?qa&raceSun=1&sunIntensity=NaN&sunAmbient=', false, false)?.ambient).toBe(.5)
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
