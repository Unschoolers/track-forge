import { describe, expect, it } from 'vitest'
import { FRAME_RATE_LIMITS } from '@/application/ports/storage'
import { FramePacer } from '@/phaser/rendering/framePacer'

describe('race presentation pacing', () => {
  for (const refresh of [30, 60, 90, 120, 144, 240]) {
    it.each(FRAME_RATE_LIMITS)(`paces %i FPS on a ${refresh} Hz display`, limit => {
      const pacer = new FramePacer()
      const frames: number[] = []
      const seconds = 10
      for (let frame = 0; frame < refresh * seconds; frame++) {
        const time = frame * 1000 / refresh
        if (pacer.shouldRender(time, limit)) frames.push(time)
      }
      expect(frames).toHaveLength(Math.min(refresh, limit) * seconds)
      const gaps = frames.slice(1).map((time, index) => time - (frames[index] ?? 0))
      const refreshMs = 1000 / refresh
      const vsyncs = Math.max(1, refresh / limit)
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(Math.floor(vsyncs) * refreshMs - 0.001)
      expect(Math.max(...gaps)).toBeLessThanOrEqual(Math.ceil(vsyncs) * refreshMs + 0.001)
    })
  }

  it('tolerates high refresh timestamp jitter without losing a vsync', () => {
    const pacer = new FramePacer()
    const frames = Array.from({ length: 120 }, (_, i) => i * 1000 / 120 + (i % 2 ? 0.3 : 0))
    expect(frames.filter(time => pacer.shouldRender(time, 120))).toHaveLength(120)
  })

  it('recovers from a stall without a catch-up burst and applies changes immediately', () => {
    const pacer = new FramePacer()
    expect(pacer.shouldRender(0, 30)).toBe(true)
    expect(pacer.shouldRender(8, 30)).toBe(false)
    expect(pacer.shouldRender(5000, 30)).toBe(true)
    expect(pacer.shouldRender(5008, 30)).toBe(false)
    expect(pacer.shouldRender(5016, 120)).toBe(true)
    expect(pacer.shouldRender(5024, 120)).toBe(true)
    pacer.reset()
    expect(pacer.shouldRender(5025, 120)).toBe(true)
  })
})
