import { describe, expect, it } from 'vitest'
import { RAIN_LAYERS } from '@/phaser/rendering/fallingRain'

describe('weather particle quality budget', () => {
  it('keeps two falling rain layers on High and progressively reduces budgets', () => {
    const budget = (quality: keyof typeof RAIN_LAYERS) => RAIN_LAYERS[quality].reduce((total, layer) => total + layer.maxAlive, 0)
    expect(RAIN_LAYERS.high).toHaveLength(2)
    expect(budget('high')).toBe(440)
    expect(budget('medium')).toBeLessThan(budget('high'))
    expect(budget('low')).toBeLessThan(budget('medium'))
    expect(RAIN_LAYERS.high.every(layer => layer.speed > 0)).toBe(true)
  })
})
