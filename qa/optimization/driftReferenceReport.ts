import { createHash } from 'node:crypto'
import { CAR_IDS } from '@/domain/carId'
import { circuit, type Layout, normalizeDriftLayout, sprint } from '@/domain/race/driftLayouts'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'
import { BrowserDriftCourseRepository } from '@/infrastructure/storage/driftCourseRepository'
import { MIN_DRIFT_REFERENCE_PROFILES, simulateDriftReference } from '../lanes/driftReference'

const REPORT_VERSION = 1

export interface ReferenceCourse {
  readonly id: string
  readonly name: string
  readonly revision?: number
  readonly layout: Layout
}

export const driftReferencePresets = [
  { id: 'sprint', name: 'S-bend', layout: sprint },
  { id: 'circuit', name: 'Parking loop', layout: circuit },
] as const satisfies readonly ReferenceCourse[]

export function readDriftReferenceInput(raw: string): readonly ReferenceCourse[] {
  if (raw.length > MAX_TRACK_EXPORT_CHARS) throw new RangeError('Drift input exceeds the track size limit')
  const value: unknown = JSON.parse(raw)
  if (value !== null && typeof value === 'object' && Object.hasOwn(value, 'courses')) {
    const repository = new BrowserDriftCourseRepository({
      get: () => raw,
      set: () => false,
      remove: () => false,
    })
    const courses = repository.list('offline-reference')
    if (courses.length === 0) throw new Error('The saved Drift collection is empty')
    return courses
  }
  return [{ id: 'custom', name: 'Custom Drift course', layout: normalizeDriftLayout(value) }]
}

/** Ordered coordinates include start and direction. Decorative changes keep the same fingerprint. */
export function driftReferenceCourseFingerprint({ routeKind, laps, seconds, points }: Layout): string {
  const geometry = points.map(({ x, y }) => [x, y])
  const rules = JSON.stringify([routeKind, laps, seconds, geometry])
  return createHash('sha256').update(rules).digest('hex')
}

export function buildDriftReferenceReport(courses: readonly ReferenceCourse[], revision: string) {
  return {
    version: REPORT_VERSION,
    revision,
    tickSeconds: RACE_TICK_SECONDS,
    minProfiles: MIN_DRIFT_REFERENCE_PROFILES,
    courses: courses.map(({ layout, ...course }) => ({
      ...course,
      fingerprint: driftReferenceCourseFingerprint(layout),
      routeKind: layout.routeKind,
      laps: layout.laps,
      seconds: layout.seconds,
      cars: CAR_IDS.map(car => simulateDriftReference(layout, car)),
    })),
  }
}
