import { DriftGhost } from './driftGhost'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import type { DriftOverlay } from '../appState'
import type { DriftBest, DriftBestStore, DriftBestTarget } from '../ports/driftBestStore'
import type { Preferences } from '../ports/storage'
import { CAR_IDS, type CarId } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES } from '@/domain/race/driftBuild'
import { driftDraftTrack, type Layout } from '@/domain/race/driftLayouts'
import { courseIdentity } from '@/domain/track/courseIdentity'

// Independent of the ordinary race verifier. Bump only for incompatible Drift scoring changes.
const SCORING_REVISION = 1
type Settings = Pick<Preferences, 'driftBuilds'>
type Selection = Pick<DriftOverlay, 'course'> & { readonly layout: Layout }
type Result = NonNullable<DriftOverlay['result']>

/** The save revision is a write token. Only a change to the course or the rules resets its best. */
export function driftBestTargets({ layout, course }: Selection, preferences: Settings) {
  // Drift uses only the cone corridor. Even trees and props are decorative.
  const { points, routeKind, laps, seconds } = layout
  const geometry = courseIdentity(driftDraftTrack({ points, routeKind, laps, seconds }, 'Drift'))
  return (car: CarId): DriftBestTarget => {
    const build = preferences.driftBuilds?.[car] ?? DEFAULT_DRIFT_BUILD
    const key = JSON.stringify([SCORING_REVISION, course?.id ?? null, geometry, layout.laps, layout.seconds,
      car, ...DRIFT_ATTRIBUTES.map(attribute => build[attribute])])
    return { key, seconds: layout.seconds }
  }
}

export function withDriftBests(
  overlay: DriftOverlay, owner: string, settings: Settings, store: DriftBestStore | undefined,
): DriftOverlay {
  if (!overlay.solo || !overlay.layout || !store) return overlay
  const target = driftBestTargets({ ...overlay, layout: overlay.layout }, settings)
  const bests: Partial<Record<CarId, DriftBest | null>> = {}
  for (const car of CAR_IDS) {
    try {
      const best = store.load(owner, target(car))
      if (best) bests[car] = best
    } catch {
      // A damaged entry must not hide other builds or prevent starting the course.
      bests[car] = null
    }
  }
  return { ...overlay, bests }
}

export type DriftAttempt = Selection & Pick<DriftOverlay, 'bests' | 'solo' | 'source' | 'lighting' | 'weather'> & {
  readonly owner: string
  readonly car: CarId
  readonly bestTarget?: DriftBestTarget
}

function resumeSelection({ layout, car, source, course, solo, bests, lighting, weather }: DriftAttempt, result?: Result): DriftOverlay {
  return { type: 'drift', layout, car, ...(source ? { source } : {}), ...(course ? { course } : {}),
    ...(solo ? { solo } : {}), ...(result ? { result } : {}), ...(bests ? { bests } : {}),
    ...(lighting ? { lighting } : {}), ...(weather ? { weather } : {}) }
}

export function prepareSoloGhost(attempt: DriftAttempt, store: DriftBestStore | undefined) {
  if (!attempt.solo || !store?.recordGhost) return
  try {
    return new DriftGhost(store.loadGhost?.(attempt.owner, driftMasteryCourse(attempt.layout), attempt.car) ?? null)
  } catch {
    // Keep driving if the ghost cannot be read. A failed read must not overwrite a stored best.
    return new DriftGhost(null)
  }
}

function saveSoloGhost(attempt: DriftAttempt, store: DriftBestStore, result: Result, ghost?: DriftGhost): Result {
  if (!ghost || !result.score) return result
  try {
    const run = ghost.finish()
    if (!run || run.score !== result.score || run.car !== attempt.car) return { ...result, ghostUnavailable: true }
    store.recordGhost?.(attempt.owner, driftMasteryCourse(attempt.layout), run)
    return result
  } catch {
    return { ...result, ghostUnavailable: true }
  }
}

export function returnToDrift(
  attempt: DriftAttempt, result: Result | undefined, store: DriftBestStore | undefined, ghost?: DriftGhost,
): DriftOverlay {
  const { owner, car, solo, bests, bestTarget } = attempt
  const overlay = resumeSelection(attempt, result)
  if (!solo || !result?.finished || !bestTarget || !store) return overlay
  const saved = saveSoloGhost(attempt, store, result, ghost)
  try {
    const { best, improved, previous } = store.record(owner, bestTarget, { score: result.score, elapsed: result.elapsed })
    const finish: Result = improved ? { ...saved, newBest: true, ...(previous ? { previousBest: previous } : {}) } : saved
    return { ...overlay, bests: { ...bests, [car]: best }, result: finish }
  } catch {
    return { ...overlay, result: { ...saved, bestUnavailable: true } }
  }
}
