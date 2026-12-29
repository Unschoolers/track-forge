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
      renderer = { snapshotState: { callback: undefined } }
      scene = {
        isActive: vi.fn(() => true),
        isProcessing: false,
        update: () => { this.scene.isProcessing = true; trace.push('update') },
      }
      step() {
        if (this.isPaused) return
        this.events.emit('pre')
        this.events.emit('step')
        this.scene.update()
        this.events.emit('post')
        this.scene.isProcessing = false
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
        expect(game.scene.isProcessing).toBe(false)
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

  it.each(['BootScene', 'RaceScene'] as const)('holds one ready %s frame but keeps input, audio and updates alive', scene => {
    trace.length = 0
    const game = new FrameLimitedGame()
    const limit = scene === 'RaceScene' ? 30 : undefined
    game.configureRaceRendering(limit, false, true, scene)
    vi.mocked(game.scene.isActive).mockReturnValueOnce(false)
    game.step(0, 8) // Still loading
    game.step(8, 8) // First fully prepared frame
    expect(trace.filter(event => event === 'draw')).toHaveLength(2)
    game.configureRaceRendering(limit, false, false, scene)
    trace.length = 0
    for (let frame = 2; frame < 120; frame++) {
      game.step(frame * 8, 8)
      expect(game.presentationSeconds).toBeUndefined()
      expect(game.scene.isProcessing).toBe(false)
    }
    expect(trace).toEqual(Array.from({ length: 118 }, () => ['pre', 'step', 'update', 'post']).flat())
    game.requestRedraw()
    game.step(960, 8)
    game.step(968, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(1)
    game.configureRaceRendering(limit, false)
    game.step(976, 8)
    expect(game.presentationSeconds).toBeCloseTo(1 / 120)
    expect(trace.filter(event => event === 'draw')).toHaveLength(2)
  })

  it('honors pending renderer snapshots and redraw requests made during a held scene update', () => {
    trace.length = 0
    const game = new FrameLimitedGame()
    game.configureRaceRendering(undefined, false, true, 'BootScene')
    game.step(0, 8)
    vi.spyOn(game.scene, 'update').mockImplementationOnce(() => game.requestRedraw())
    game.step(8, 8)
    game.step(16, 8)
    game.step(24, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(2)
    game.renderer.snapshotState.callback = vi.fn()
    game.step(32, 8)
    expect(trace.filter(event => event === 'draw')).toHaveLength(3)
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
