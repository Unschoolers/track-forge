import type { Vector2 } from '@/domain/model'
import { DRIFT_HALF_WIDTH } from './driftCourse'
import { type DriftCupCalibrationCourse, type DriftCupCalibrationReport, previewDriftLine } from './driftLineEvidence'
import { road } from './driftLayouts'

export interface DriftLinePreview {
  readonly id: string
  readonly center: readonly Vector2[]
  readonly manual: readonly Vector2[]
  readonly auto: readonly Vector2[]
  readonly halfWidth: number
}

const MAX_PREVIEW_ROAD_POINTS = 400

function previewCourse(course: DriftCupCalibrationCourse, { car, build }: DriftCupCalibrationReport): DriftLinePreview {
  const scope = { layout: course.layout, car, build }
  const path = road(course.layout)
  const stride = Math.max(1, Math.ceil(path.points.length / MAX_PREVIEW_ROAD_POINTS))
  const center = path.points.filter((_, i) => i % stride === 0 || i === path.points.length - 1)
    .map(({ x, y }) => ({ x, y }))
  return {
    id: course.id, center, halfWidth: DRIFT_HALF_WIDTH,
    manual: course.manual.best ? previewDriftLine({ ...scope, pedals: 'manual' }, course.manual.best.inputs) : [],
    auto: course.auto.best ? previewDriftLine({ ...scope, pedals: 'auto' }, course.auto.best.inputs) : [],
  }
}

export function previewDriftCalibration(report: DriftCupCalibrationReport): readonly DriftLinePreview[] {
  return report.courses.map(course => previewCourse(course, report))
}
