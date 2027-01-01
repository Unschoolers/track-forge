import type { CarId } from '@/domain/model'
import type { DriftGhostRun } from '@/application/race/driftGhost'

/** Only a legal Solo finish can be a candidate. Keep the unrounded crossing time for ties. */
export interface DriftBest {
  readonly score: number
  readonly elapsed: number
}

export interface DriftBestTarget {
  readonly key: string
  readonly seconds: number
}

export interface DriftBestStore {
  load(owner: string, target: DriftBestTarget): DriftBest | null
  record(owner: string, target: DriftBestTarget, candidate: DriftBest): {
    readonly best: DriftBest
    readonly improved: boolean
    readonly previous?: DriftBest
  }
  loadGhost?(owner: string, course: string, car: CarId): DriftGhostRun | null
  recordGhost?(owner: string, course: string, run: DriftGhostRun): void
}

export function improvesDriftBest(candidate: DriftBest, previous: DriftBest | null): boolean {
  if (!previous) return true
  if (candidate.score !== previous.score) return candidate.score > previous.score
  return candidate.elapsed < previous.elapsed
}
