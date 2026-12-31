import { createDriftCourse } from '@/domain/race/driftCourse'
import { HALF, LOT, road, type Layout } from '@/domain/race/driftLayouts'
import { lot } from '@/presentation/driftLot'

export { parking, context } from '@/presentation/driftLot'

const { width: WIDTH, height: HEIGHT } = LOT

export function renderDriftLot(ctx: CanvasRenderingContext2D, surface: CanvasPattern, layout: Layout) {
  const path = road(layout)
  const course = createDriftCourse(path, layout.laps)
  lot(path, course, surface)(ctx, { x: WIDTH * HALF, y: HEIGHT * HALF }, WIDTH * HALF)
  return course
}
