// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SceneControllerPort } from '@/phaser/scenes/EditorScene'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { RaceControlsPort } from '@/application/ports/input'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

const { getScene, sceneStart, sceneStop, isActive, wake, isSleeping, onBoot, draw } = vi.hoisted(() => ({
  isActive: vi.fn(() => true),
  getScene: vi.fn(() => ({ cameras: { main: { rotation: .75 } } })),
  onBoot: vi.fn<(game: FrameLimitedGame) => void>(),
  draw: vi.fn(),
  wake: vi.fn(),
  isSleeping: vi.fn(),
  sceneStart: vi.fn(),
  sceneStop: vi.fn(),
}))

vi.mock('phaser', () => ({
  default: {
    Game: class {
      isRunning = true
      loop = { rawDelta: 16 }
      events = { emit: vi.fn() }
      scene = { getScene, start: sceneStart, stop: sceneStop, isActive, wake, isSleeping, update: vi.fn() }
      canvas = document.createElement('canvas')
      renderer = { on: vi.fn(), off: vi.fn(), snapshotState: {} }
      scale = { width: 0, height: 0, resize: vi.fn() }
      constructor(config: { callbacks?: { postBoot?: (game: unknown) => void } }) {
        config.callbacks?.postBoot?.(this)
        onBoot(this as unknown as FrameLimitedGame)
      }
      step() { draw() }
      destroy() {}
    },
    Renderer: { Events: { RESTORE_WEBGL: 'restorewebgl' } },
    Core: { Events: { PRE_STEP: 'pre', STEP: 'step', POST_STEP: 'post' } },
    Scale: { NONE: 0 },
  },
}))
vi.mock('@/phaser/scenes/BootScene', () => ({ BootScene: class {} }))
vi.mock('@/phaser/scenes/EditorScene', () => ({ EditorScene: class {} }))
vi.mock('@/phaser/scenes/RaceScene', () => ({ RaceScene: class {} }))
vi.mock('@/phaser/rendering/racePresentationPreparation', () => ({
  RacePresentationPreparation: class { cancel = vi.fn(); handoff = vi.fn(); setForeground = vi.fn() },
}))

import { PhaserSceneHost } from '@/phaser/sceneHost'
import type { FrameLimitedGame } from '@/phaser/frameLimitedGame'

describe('PhaserSceneHost', () => {
  afterEach(() => { vi.clearAllMocks() })

  function fixture() {
    const round = { runId: 1, nearby: false, paused: false }
    const app = { currentTrack: { id: 'same-circuit' }, paused: false, preferences: { graphicsQuality: 'low', showGhost: true } }
    const controller = {
      snapshot: () => app,
    } as unknown as SceneControllerPort
    const raceSession = {
      snapshot: () => ({ runId: round.runId, setup: { lighting: 'day', mode: round.nearby ? 'nearby' : 'normal' }, state: { paused: round.paused } }),
    } as unknown as RaceSessionPort
    const parent = document.createElement('div')
    const host = new PhaserSceneHost(
      parent,
      controller,
      raceSession,
      { raceControls: {} as RaceControlsPort,
      geometry: {} as TrackGeometryService },
    )

    return { host, controller, round, app, parent }
  }

  function countDraws() {
    const game = onBoot.mock.lastCall?.[0]
    if (!game) throw new Error('Phaser did not boot')
    let time = 0
    const draws = () => {
      draw.mockClear()
      for (let i = 0; i < 4; i++) {
        time += 16
        game.step(time, 16)
      }
      return draw.mock.calls.length
    }
    return { game, draws }
  }

  it('reads the displayed camera rotation only while the race scene is active', () => {
    const { host } = fixture()
    host.start('race')
    try {
      isActive.mockReturnValueOnce(false)
      expect(host.raceCameraRotation()).toBeUndefined()
      expect(host.raceCameraRotation()).toBe(.75)
      expect(getScene).toHaveBeenCalledExactlyOnceWith('RaceScene')
    } finally { host.destroy() }
  })

  it('holds Home and local pause, keeping the editor, Nearby and unpaused sessions live', () => {
    const { host, app, round } = fixture()
    host.start('home')
    const { draws } = countDraws()
    try {
      expect(draws()).toBe(1)
      host.start('home')
      expect(draws()).toBe(0)
      host.start('editor')
      expect(draws()).toBe(4)
      host.start('race')
      expect(draws()).toBe(4)
      app.paused = true
      host.start('race')
      expect(draws()).toBe(4)
      round.paused = true
      host.start('race')
      expect(draws()).toBe(1)
      host.start('race')
      expect(draws()).toBe(0)
      app.preferences = { ...app.preferences, showGhost: false }
      host.start('race')
      expect(draws()).toBe(1)
      round.nearby = true
      host.start('race')
      expect(draws()).toBe(4)
      host.start('home')
      expect(draws()).toBe(1)
    } finally { host.destroy() }
  })

  it('refreshes a held frame on resize, foreground and context restoration', () => {
    const { host, parent } = fixture()
    host.start('home')
    const { game, draws } = countDraws()
    try {
      expect(draws()).toBe(1)
      Object.defineProperties(parent, { clientWidth: { value: 320 }, clientHeight: { value: 680 } })
      window.dispatchEvent(new Event('resize'))
      expect(draws()).toBe(1)
      host.setRacePreparationForeground(false)
      host.setRacePreparationForeground(true)
      expect(draws()).toBe(1)
      const restore = vi.mocked(game.renderer.on).mock.calls.find(([event]) => event === 'restorewebgl')?.[1]
      if (!restore) throw new Error('Missing context recovery')
      restore()
      expect(draws()).toBe(1)
      game.canvas.dispatchEvent(new Event('contextrestored'))
      expect(draws()).toBe(1)
    } finally { host.destroy() }
  })

  it('recreates the race scene for a same-track Nearby rematch, but not for countdown or frame updates', () => {
    const { host, round } = fixture()
    host.start('home')
    host.start('race')
    expect(sceneStart).toHaveBeenCalledWith('RaceScene')
    sceneStart.mockClear()
    sceneStop.mockClear()

    // Normal state / countdown publications must not re-create graphics or inputs.
    host.start('race')
    expect(sceneStart).not.toHaveBeenCalled()
    expect(sceneStop).not.toHaveBeenCalled()

    // Nearby rematches remain on the same screen, circuit and lighting.
    round.runId += 1
    host.start('race')
    expect(sceneStop).toHaveBeenCalledExactlyOnceWith('RaceScene')
    expect(sceneStart).toHaveBeenCalledExactlyOnceWith('RaceScene')

    sceneStart.mockClear()
    sceneStop.mockClear()
    host.start('race')
    expect(sceneStart).not.toHaveBeenCalled()
    expect(sceneStop).not.toHaveBeenCalled()
    host.destroy()
  })

  it('retains the road while the race loads and wakes the baked editor on return', () => {
    const { host, controller } = fixture()
    host.start('home')
    host.start('editor')
    const initialSnapshot = controller.snapshot()
    vi.spyOn(controller, 'snapshot').mockReturnValue({ ...initialSnapshot, previewOrigin: 'editor' })
    sceneStop.mockClear()
    host.start('race')
    expect(sceneStart).toHaveBeenCalledWith('RaceScene')
    expect(sceneStop).not.toHaveBeenCalledWith('EditorScene')
    isSleeping.mockReturnValueOnce(true)
    sceneStart.mockClear()
    host.start('editor')
    expect(wake).toHaveBeenCalledExactlyOnceWith('EditorScene')
    expect(sceneStart).not.toHaveBeenCalledWith('EditorScene')
    host.destroy()
  })
})
