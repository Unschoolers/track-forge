// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { starterLevel } from '@/domain/playground/levels'
import type { PlaygroundProgress } from '@/domain/playground/model'
import { createPlaygroundRun } from '@/domain/playground/run'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createPlaygroundHeader } from '@/ui/playground/hud'

describe('Precision Jump results', () => {
  it.each(['complete', 'miss'] as const)('displays the scored %s and restores controls on restart', outcome => {
    const { track, rules } = starterLevel('precision-jump', 'grass')
    const game = createPlaygroundRun(rules)
    const path = new TrackGeometryService().get(track).path
    const state = createRace({ path, routeKind: 'point-to-point', playerCar: 'red', difficulty: 'normal', laps: 1 })
    const snapshot: RaceSessionSnapshot = {
      track, state, setup: { car: 'red', difficulty: 'normal', laps: 1, playground: game },
      telemetry: { phase: 'running', countdown: 0, elapsed: 0, position: 1, vehicleCount: 1, lap: 1, totalLaps: 1 },
      standings: [], result: null,
    }
    const hud = createPlaygroundHeader({ snapshot: () => snapshot }, vi.fn())
    const initial = game.read()
    const result: PlaygroundProgress = { ...initial, distance: outcome === 'miss' ? 128.451 : 0, outcome }
    const read = vi.spyOn(game, 'read').mockReturnValue({ ...initial, outcome: 'timeout' })
    hud.renderRaceTiming(snapshot)
    expect(hud.element.dataset.landing).toBeUndefined()
    read.mockReturnValue(result)
    hud.renderRaceTiming(snapshot)
    hud.renderRaceTiming(snapshot)
    expect(hud.element.dataset.landing).toBe(outcome)
    const panels = hud.element.querySelectorAll('[role=status]')
    expect(panels).toHaveLength(1)
    expect(panels[0]?.textContent).toContain(outcome === 'miss' ? '128.45' : '0.00')
    read.mockRestore()
    hud.renderRaceTiming(snapshot)
    expect(hud.element.dataset.landing).toBeUndefined()
    expect(hud.element.querySelector('[role=status]')).toBeNull()
  })
})
