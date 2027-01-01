import { describe, expect, it } from 'vitest'
import { DriftGhost, type DriftGhostRun } from '@/application/race/driftGhost'
import type { RaceVehicle } from '@/domain/race/raceState'

function vehicle(x: number): RaceVehicle {
  return {
    id: 'player', car: 'blue', player: true, x, y: 0, angle: 0, vx: 1, vy: 0, yawRate: 0, speed: 1, slip: 0,
    braking: false, lane: 0, ai: null, aiPace: 1, pathIndex: 0, pathDistance: x, z: 0, verticalVelocity: 0,
    grounded: true, suspensionCompression: 0, landingIntensity: 0, contactLoad: 1, structureRunId: null,
    nextSector: 0, lap: 0, currentSurface: 'street', onCurb: false, stuckDuration: 0, finishedAt: null,
  }
}

const previous: DriftGhostRun = {
  car: 'blue', time: 1, score: 100,
  frames: [
    { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: 1, x: 10, y: 0, z: 0, angle: 0, structureRunId: null },
  ],
  scores: [[0, 0], [0.5, 100]],
}

describe('Solo Drift ghost', () => {
  it('records only banked score changes and reuses cut-aware race ghost poses', () => {
    const ghost = new DriftGhost(previous)
    ghost.start('blue', vehicle(0))
    ghost.sample(vehicle(1), 0.1, 0)
    ghost.sample(vehicle(2), 0.2, 20)
    ghost.recover(vehicle(3), vehicle(4), 0.3, 20)
    ghost.sample(vehicle(5), 0.4, 40)

    expect(ghost.scoreAt(0.49)).toBe(0)
    expect(ghost.scoreAt(0.5)).toBe(100)
    expect(ghost.scoreAt(2)).toBe(100)
    const run = ghost.finish()
    expect(run).toMatchObject({ car: 'blue', time: 0.4, score: 40, scores: [[0, 0], [0.2, 20], [0.4, 40]] })
    expect(run?.frames.some(frame => frame.cut)).toBe(true)
    expect(ghost.finish()).toBe(run)
  })

  it('requires an initialized, positive-duration run before it can be finished', () => {
    const ghost = new DriftGhost(null)
    expect(ghost.finish()).toBeNull()
    ghost.start('blue', vehicle(0))
    expect(ghost.finish()).toBeNull()
  })

  it('keeps score sampling bounded during long runs', () => {
    const ghost = new DriftGhost(null)
    ghost.start('blue', vehicle(0))
    for (let tick = 1; tick <= 3500; tick++) ghost.sample(vehicle(tick), tick / 60, tick)
    const run = ghost.finish()
    expect(run?.scores.length).toBeLessThanOrEqual(3000)
    expect(run?.scores.at(-1)).toEqual([3500 / 60, 3500])
  })
})
