// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { AntennaSpring } from '@/phaser/rendering/antennaSpring'

function turn(spring: AntennaSpring, rate: number, fps: number, seconds: number) {
  let lean = 0
  for (let i = 0; i < fps * seconds; i++) lean = spring.step(0, 1 / fps, rate)
  return lean
}

describe('antenna motion', () => {
  it('lags turns, rebounds on release, then settles', () => {
    const spring = new AntennaSpring()
    const lean = turn(spring, 2, 60, 0.5)
    expect(lean).toBeLessThan(-0.1)
    expect(spring.step(0, 0, 0)).toBe(lean)
    expect(turn(spring, 0, 60, 1 / 6)).toBeGreaterThan(0.025)
    expect(turn(spring, 0, 60, 1)).toBeCloseTo(0, 3)
  })

  it('is symmetric, bounded on sharp turns and frame-rate independent', () => {
    const lean = turn(new AntennaSpring(), 10, 30, 0.2)
    expect(lean).toBeGreaterThan(-0.33)
    expect(lean).toBeLessThan(-0.24)
    expect(turn(new AntennaSpring(), -10, 120, 0.2)).toBeCloseTo(-lean, 8)
  })

  it('uses the short heading change across the wrap for nearby cars and resets on discontinuities', () => {
    const spring = new AntennaSpring()
    expect(spring.step(Math.PI - 0.01, 0.02)).toBe(0)
    expect(spring.step(-Math.PI + 0.01, 0.02)).toBeCloseTo(new AntennaSpring().step(0, 0.02, 1), 8)
    expect(spring.step(0, 0.02)).toBe(0)
    expect(spring.step(0, 1, 2)).toBe(0)
  })
})
