import { createDriftCourse, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { HALF, LOT, road, type Layout } from '@/domain/race/driftLayouts'
import { context, lot, parking } from '@/presentation/driftLot'
import { DEFAULT_DRIFT_ENVIRONMENT } from '@/domain/race/driftAppearance'
import { getTrackEnvironment } from '@/presentation/environments'
import { getEnvironmentTileImage, GROUND_TILE_PADDING } from '@/presentation/environments/environmentTileImage'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'

export { context }

export async function driftMapSurface({ environmentId = DEFAULT_DRIFT_ENVIRONMENT }: Layout) {
  if (environmentId === DEFAULT_DRIFT_ENVIRONMENT) return parking()
  const tile = document.createElement('canvas')
  tile.width = tile.height = GROUND_TILE_SIZE
  const ctx = context(tile)
  ctx.fillStyle = getTrackEnvironment(environmentId).day.raceGround
  ctx.fillRect(0, 0, tile.width, tile.height)
  ctx.drawImage(getEnvironmentTileImage(environmentId, 0, false), -GROUND_TILE_PADDING, -GROUND_TILE_PADDING)
  const pattern = ctx.createPattern(tile, 'repeat')
  if (!pattern) throw new Error('Unable to render the course map.')
  return pattern
}

// Fit both lane edges plus half a lane of space around the cones.
const FIT_HALF_WIDTHS = 3
const CORRIDOR_PADDING = DRIFT_HALF_WIDTH * FIT_HALF_WIDTHS
const { width: WIDTH, height: HEIGHT } = LOT

export function renderDriftLot(ctx: CanvasRenderingContext2D, surface: CanvasPattern, layout: Layout) {
  const path = road(layout)
  const course = createDriftCourse(path, layout.laps)
  // Fit the actual cone corridor, including short or off-centre saved routes.
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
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
