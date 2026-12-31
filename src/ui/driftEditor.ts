import { createDriftCourse, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { HALF, LOT, road, type Layout } from '@/domain/race/driftLayouts'
import { lot } from '@/presentation/driftLot'

export { parking, context } from '@/presentation/driftLot'

// Fit both lane edges plus half a lane of space around the cones.
const FIT_HALF_WIDTHS = 3
const CORRIDOR_PADDING = DRIFT_HALF_WIDTH * FIT_HALF_WIDTHS
const { width: WIDTH, height: HEIGHT } = LOT

export function renderDriftLot(ctx: CanvasRenderingContext2D, surface: CanvasPattern, layout: Layout) {
  const path = road(layout)
  const course = createDriftCourse(path, layout.laps)
  // Fit the actual cone corridor, including short or off-centre saved routes.
  let left = WIDTH
  let right = 0
  let top = HEIGHT
  let bottom = 0
  for (const { x, y } of path.points) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  const center = { x: (left + right) * HALF, y: (top + bottom) * HALF }
  const scale = Math.min(WIDTH / (right - left + CORRIDOR_PADDING), HEIGHT / (bottom - top + CORRIDOR_PADDING))
  ctx.save()
  ctx.translate(WIDTH * HALF, HEIGHT * HALF)
  ctx.scale(scale, scale)
  ctx.translate(-center.x, -center.y)
  lot(path, course, surface)(ctx, center, WIDTH * HALF / scale)
  ctx.restore()
  return course
}
