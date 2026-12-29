import { describe, expect, it, vi } from 'vitest'
import { FRAME_RATE_LIMITS } from '@/application/ports/storage'
import { raceRenderFrames } from '@/presentation/raceRenderFrames'

const { trace } = vi.hoisted(() => ({ trace: [] as string[] }))
vi.mock('phaser', () => ({
  default: {
    Core: { Events: { PRE_STEP: 'pre', STEP: 'step', POST_STEP: 'post' } },
    Game: class {
      isPaused = false
      loop = { rawDelta: 1000 / 120 }
      events = { emit: (event: string) => trace.push(event) }
      scene = { update: () => trace.push('update') }
      step() {
        if (this.isPaused) return
        this.events.emit('pre')
        this.events.emit('step')
        this.scene.update()
        this.events.emit('post')
        trace.push('draw')
      }
      destroy() { trace.push('destroy') }
    },
  },
}))

import { FrameLimitedGame } from '@/phaser/frameLimitedGame'

describe('render-only Phaser frame limiting', () => {
  it.each(FRAME_RATE_LIMITS)('keeps every input and scene step but submits %i FPS', limit => {
    trace.length = 0
    const game = new FrameLimitedGame()
    game.configureRaceRendering(limit, true)
    const submitted: number[] = []
    const unsubscribe = raceRenderFrames.subscribe(time => submitted.push(time))
    const deltas: number[] = []
    try {
      for (let frame = 0; frame < 120; frame++) {
        const time = frame * 1000 / 120
        const start = trace.length
        game.step(time, 16)
        const steps = trace.slice(start)
        expect(steps.slice(0, 4)).toEqual(['pre', 'step', 'update', 'post'])
        if (game.presentationSeconds !== undefined) {
          expect(steps).toHaveLength(5)
          deltas.push(game.presentationSeconds)
        } else expect(steps).toHaveLength(4)
      }
      expect(submitted).toHaveLength(limit)
      expect(trace.filter(event => event === 'draw')).toHaveLength(limit)
      expect(trace.filter(event => event === 'update')).toHaveLength(120)
      expect(deltas.slice(1).every(delta => Math.abs(delta - 1 / limit) < 0.000001)).toBe(true)
    } finally { unsubscribe() }
  })

  it('applies changes immediately, restores ordinary menu rendering and honors pause/destroy', () => {
    trace.length = 0
    const game = new FrameLimitedGame()
    game.configureRaceRendering(30, false)
    game.step(0, 8)
    game.step(8, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(1)
    game.configureRaceRendering(60, false)
    game.step(16, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(2)
    game.configureRaceRendering(undefined, false)
    game.step(24, 8)
    game.step(32, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(4)
    game.isPaused = true
    game.step(40, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(4)
    game.destroy(true)
    expect(trace.at(-1)).toBe('destroy')
  })
})
