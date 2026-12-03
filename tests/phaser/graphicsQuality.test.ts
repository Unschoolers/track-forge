import { describe, expect, it } from 'vitest'
import { backingSize, editorGraphicsPixelRatio, graphicsPixelRatio } from '@/phaser/rendering/graphicsQuality'

describe('race graphics quality', () => {
  it('renders the same viewport at low, medium and native backing densities', () => {
    expect(backingSize(360, 780, graphicsPixelRatio('low', 3))).toEqual({ width: 360, height: 780 })
    expect(backingSize(360, 780, graphicsPixelRatio('medium', 3))).toEqual({ width: 720, height: 1560 })
    expect(backingSize(360, 780, graphicsPixelRatio('high', 3))).toEqual({ width: 1080, height: 2340 })
  })
  it('defaults to medium without supersampling a lower-density display', () => {
    expect(graphicsPixelRatio(undefined, 3)).toBe(2)
    expect(graphicsPixelRatio('medium', 1.5)).toBe(1.5)
    expect(graphicsPixelRatio('high', 1)).toBe(1)
    expect(graphicsPixelRatio('high', NaN)).toBe(1)
  })
})

describe('editor graphics quality', () => {
  it('bounds mobile backing density and keeps low, medium and high distinct', () => {
    expect(editorGraphicsPixelRatio('low', 2.625)).toBe(1)
    expect(editorGraphicsPixelRatio('medium', 2.625)).toBe(1.5)
    expect(editorGraphicsPixelRatio('high', 2.625)).toBe(2)
    expect(backingSize(390, 844, editorGraphicsPixelRatio('medium', 2.625)))
      .toEqual({ width: 585, height: 1266 })
  })

  it('does not supersample displays below the selected quality cap', () => {
    expect(editorGraphicsPixelRatio(undefined, 1.25)).toBe(1.25)
    expect(editorGraphicsPixelRatio('high', 1)).toBe(1)
    expect(editorGraphicsPixelRatio('high', NaN)).toBe(1)
  })
})
