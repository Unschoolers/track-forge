// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { SceneControllerPort } from '@/phaser/scenes/EditorScene'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { RaceControlsPort } from '@/application/ports/input'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'

const { sceneStart, sceneStop, isActive, wake, isSleeping } = vi.hoisted(() => ({
  isActive: vi.fn(),
  wake: vi.fn(),
  isSleeping: vi.fn(),
  sceneStart: vi.fn(),
  sceneStop: vi.fn(),
}))

vi.mock('phaser', () => ({
  default: {
    Game: class {
      scene = { start: sceneStart, stop: sceneStop, isActive, wake, isSleeping }
      destroy = vi.fn()
    },
    Scale: { NONE: 0 },
  },
}))
vi.mock('@/phaser/scenes/BootScene', () => ({ BootScene: class {} }))
vi.mock('@/phaser/scenes/EditorScene', () => ({ EditorScene: class {} }))
vi.mock('@/phaser/scenes/RaceScene', () => ({ RaceScene: class {} }))
vi.mock('@/phaser/rendering/racePresentationPreparation', () => ({
  RacePresentationPreparation: class { cancel = vi.fn(); handoff = vi.fn() },
}))

import { PhaserSceneHost } from '@/phaser/sceneHost'

describe('PhaserSceneHost', () => {
  function fixture() {
    const round = { runId: 1 }
    const controller = {
      snapshot: () => ({ currentTrack: { id: 'same-circuit' }, preferences: { graphicsQuality: 'low' } }),
    } as unknown as SceneControllerPort
    const raceSession = {
      snapshot: () => ({ runId: round.runId, setup: { lighting: 'day' } }),
    } as unknown as RaceSessionPort
    const host = new PhaserSceneHost(
      document.createElement('div'),
      controller,
      raceSession,
      { raceControls: {} as RaceControlsPort,
      geometry: {} as TrackGeometryService },
    )

    return { host, controller, round }
  }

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
    vi.spyOn(controller, 'snapshot').mockReturnValue({ ...initialSnapshot, editorTestDrive: true })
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
