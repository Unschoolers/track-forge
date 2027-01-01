import type { CarId } from '@/domain/model'
import type { RaceVehicle, RaceState } from '@/domain/race/raceState'
import type { DriftTrial } from '@/domain/race/driftTrial'
import { GhostRecording } from './ghostRecording'
import type { GhostFrame, GhostRun } from './ghostReplay'

export interface DriftGhostRun extends GhostRun {
  readonly score: number
  readonly scores: readonly (readonly [number, number])[]
}

/** Records presentation poses and the sparse times when banked Drift score changes. */
export class DriftGhost {
  private recording: GhostRecording | null = null
  private car: CarId | null = null
  private readonly scores: Array<readonly [number, number]> = [[0, 0]]
  private latestPlayer: RaceVehicle | null = null
  private latestElapsed = 0
  private latestScore = 0
  private completed: DriftGhostRun | null = null

  constructor(readonly previous: DriftGhostRun | null) {}

  start(car: CarId, player: RaceVehicle | undefined): void {
    if (!player) return
    this.car = car
    this.recording = new GhostRecording(player)
    this.latestPlayer = player
    this.latestElapsed = 0
    this.latestScore = 0
    this.scores.splice(0, this.scores.length, [0, 0])
    this.completed = null
  }

  sample(player: RaceVehicle, elapsed: number, score: number): void {
    if (this.completed || !this.recording || !validSample(elapsed, score)) return
    this.latestPlayer = player
    this.latestElapsed = elapsed
    this.latestScore = score
    this.recording.sample(player, elapsed)
    this.recordScore(elapsed, score)
  }

  recover(before: RaceVehicle, after: RaceVehicle, elapsed: number, score: number): void {
    if (this.completed || !this.recording || !validSample(elapsed, score)) return
    this.recording.recover(before, after, elapsed)
    this.latestPlayer = after
    this.latestElapsed = elapsed
    this.latestScore = score
    this.recordScore(elapsed, score)
  }

  finish(): DriftGhostRun | null {
    if (this.completed) return this.completed
    if (!this.latestPlayer || this.latestElapsed <= 0 || !this.recording || !this.car) return null
    const frames = this.recording.finish(this.latestPlayer, this.latestElapsed)
    if (!frames?.length) return null
    this.completed = freezeDriftGhost({ car: this.car, time: this.latestElapsed, frames, score: this.latestScore, scores: this.scores })
    return this.completed
  }

  scoreAt(elapsed: number): number | undefined {
    const run = this.previous
    if (!run || !Number.isFinite(elapsed) || elapsed < 0) return undefined
    if (elapsed >= run.time) return run.score
    let low = 0
    let high = run.scores.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if ((run.scores[mid]?.[0] ?? Infinity) <= elapsed) low = mid + 1
      else high = mid
    }
    return run.scores[Math.max(0, low - 1)]?.[1]
  }

  private recordScore(elapsed: number, score: number): void {
    const last = this.scores.at(-1)
    if (!last || score === last[1]) return
    if (elapsed < last[0]) return
    if (elapsed === last[0]) this.scores[this.scores.length - 1] = [elapsed, score]
    else {
      this.scores.push([elapsed, score])
      if (this.scores.length > MAX_DRIFT_GHOST_SCORES) this.compactScores()
    }
  }

  private compactScores(): void {
    const first = this.scores[0]
    if (!first) return
    const compacted = [first]
    const stride = 2
    for (let index = stride; index < this.scores.length - 1; index += stride) {
      const score = this.scores[index]
      if (score) compacted.push(score)
    }
    const last = this.scores.at(-1)
    if (last && last !== compacted.at(-1)) compacted.push(last)
    this.scores.splice(0, this.scores.length, ...compacted)
  }
}

export const MAX_DRIFT_GHOST_SCORES = 3000

interface SoloDriftSession {
  readonly soloDriftGhost?: DriftGhost
  readonly driftTrial?: DriftTrial
}

export function captureSoloDriftFinish(
  setup: SoloDriftSession | null, result: { readonly outcome: string; readonly playerTime: number | null }, state: RaceState,
): void {
  if (!setup?.soloDriftGhost || result.outcome !== 'finished' || result.playerTime === null) return
  const player = state.vehicles.find(vehicle => vehicle.player)
  if (player) sampleSoloDriftGhost(setup, player, result.playerTime)
}

export function sampleSoloDriftGhost(setup: SoloDriftSession | null, player: RaceVehicle, elapsed: number): void {
  if (setup?.soloDriftGhost && setup.driftTrial) setup.soloDriftGhost.sample(player, elapsed, setup.driftTrial.read().score.banked)
}

export function recoverSoloDriftGhost(setup: SoloDriftSession | null, before: RaceVehicle, after: RaceVehicle, elapsed: number): void {
  if (setup?.soloDriftGhost && setup.driftTrial) setup.soloDriftGhost.recover(before, after, elapsed, setup.driftTrial.read().score.banked)
}

function validSample(elapsed: number, score: number): boolean {
  return Number.isFinite(elapsed) && elapsed >= 0 && Number.isSafeInteger(score) && score >= 0
}

export function freezeDriftGhost(run: DriftGhostRun): DriftGhostRun {
  const frames: GhostFrame[] = run.frames.map(frame => Object.freeze({ ...frame }))
  return Object.freeze({ ...run, frames: Object.freeze(frames),
    scores: Object.freeze(run.scores.map(score => Object.freeze([score[0], score[1]] as const))) })
}
