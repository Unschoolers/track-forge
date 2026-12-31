import { MAX_CUP_ROUNDS } from './cupLineup'
import type { DriftCupCalibrationCourse, DriftCupCalibrationReport } from './driftLineEvidence'
import { validCupDisplayTitle } from './weeklyCupConfiguration'

export const MAX_DRIFT_CALIBRATION_BYTES = 24 * 1024 * 1024
export const DRIFT_DRAFT_KIND = 'private-drift-cup-draft'
export interface DriftCupPrivateDraft {
  readonly kind: typeof DRIFT_DRAFT_KIND
  readonly version: 1
  readonly title: string
  readonly calibration: DriftCupCalibrationReport
}

export function createDriftCupPrivateDraft(title: string, report: DriftCupCalibrationReport,
  courses: readonly DriftCupCalibrationCourse[]): DriftCupPrivateDraft {
  if (!validCupDisplayTitle(title) || !courses.length || courses.length > MAX_CUP_ROUNDS ||
      new Set(courses).size !== courses.length || !courses.every(course => report.courses.includes(course)))
    throw new Error('Choose a valid title and at least one unique calibrated round.')
  return { kind: DRIFT_DRAFT_KIND, version: 1, title, calibration: { ...report, courses } }
}
