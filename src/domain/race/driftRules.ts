import { isRaceLapCount } from './raceLaps'
import type { DriftRules, RouteKind } from '../model'

export const MIN_DRIFT_SECONDS = 10
export const MAX_DRIFT_SECONDS = 300

export function validDriftRules(value: unknown, routeKind: RouteKind): value is DriftRules {
  if (!isDriftRulesRecord(value)) return false
  return Number.isInteger(value.seconds) && value.seconds >= MIN_DRIFT_SECONDS && value.seconds <= MAX_DRIFT_SECONDS &&
    isRaceLapCount(value.laps) && (routeKind === 'circuit' || value.laps === 1)
}

function isDriftRulesRecord(value: unknown): value is Record<'seconds' | 'laps', number> {
  return typeof value === 'object' && value !== null && 'seconds' in value && typeof value.seconds === 'number' &&
    'laps' in value && typeof value.laps === 'number'
}
