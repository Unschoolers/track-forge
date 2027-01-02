import type Phaser from 'phaser'
import type { Vector2 } from '@/domain/model'
import { DRIFT_HALF_WIDTH, type DriftCourse } from '@/domain/race/driftCourse'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { HALF } from '@/domain/race/driftLayouts'
import type { PlaceCone } from '@/presentation/courseCones'
import { lot } from '@/presentation/driftLot'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const TEXTURE_LIMIT = 2_048
// The cone sprites extend beyond the corridor. Keep their full footprint in the raster.
const CONE_SIZE = 24
const MARKING_PADDING = DRIFT_HALF_WIDTH + CONE_SIZE
const WINDOW_PADDING = { world: 384, screen: 192 }
const MIN_CACHED_DENSITY = 0.75

interface MarkingWindow {
  readonly bounds: WorldBounds
  readonly density: number
  readonly width: number
  readonly height: number
}

export function driftMarkingBounds(points: readonly Vector2[]): WorldBounds | undefined {
  if (!points.length) return undefined
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const { x, y } of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { left: left - MARKING_PADDING, top: top - MARKING_PADDING,
    right: right + MARKING_PADDING, bottom: bottom + MARKING_PADDING }
}

function intersection(a: WorldBounds, b: WorldBounds): WorldBounds | undefined {
  const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top)
  const right = Math.min(a.right, b.right), bottom = Math.min(a.bottom, b.bottom)
  if (left >= right || top >= bottom) return undefined
  return { left, top, right, bottom }
}

function contains(outer: WorldBounds, inner: WorldBounds): boolean {
  return inner.left >= outer.left && inner.right <= outer.right &&
    inner.top >= outer.top && inner.bottom <= outer.bottom
}

function windowRadius(view: GroundViewport, visible: WorldBounds): number {
  const reach = Math.max(visible.right - visible.left, visible.bottom - visible.top) * HALF
  return reach + Math.max(WINDOW_PADDING.world, WINDOW_PADDING.screen / view.zoom)
}

function markingWindow(view: GroundViewport, course: WorldBounds, radius: number, density: number): MarkingWindow {
  const { centerX, centerY } = view
  // Cache the entire route whenever it fits at this density, including on small phone views.
  const complete = Math.max(course.right - course.left, course.bottom - course.top) * density <= TEXTURE_LIMIT
  const area = complete ? course : { left: Math.max(course.left, centerX - radius), top: Math.max(course.top, centerY - radius),
    right: Math.min(course.right, centerX + radius), bottom: Math.min(course.bottom, centerY + radius) }
  const { left, top } = area
  const width = Math.min(TEXTURE_LIMIT, Math.ceil((area.right - left) * density))
  const height = Math.min(TEXTURE_LIMIT, Math.ceil((area.bottom - top) * density))
  return { bounds: { left, top, right: left + width / density, bottom: top + height / density },
    density, width, height }
}

/** Keep one reusable camera raster, independent of a course's world extent. */
export class DriftMarkings {
  private texture: Phaser.Textures.CanvasTexture | undefined
  private image: Phaser.GameObjects.Image | undefined
  private source: { bounds: WorldBounds; paint: ReturnType<typeof lot> } | undefined
  private cached: MarkingWindow | undefined

  constructor(private readonly scene: Phaser.Scene, private readonly key: string) {}

  setCourse(path: RoadPath, course: Pick<DriftCourse, 'gates'>, placeCone?: PlaceCone): void {
    const bounds = driftMarkingBounds(path.points)
    this.source = bounds ? { bounds, paint: lot(path, course, undefined, placeCone) } : undefined
    this.invalidate()
  }

  render(view: GroundViewport): void {
    const source = this.source
    if (!source || !Number.isFinite(view.zoom) || view.zoom <= 0) { this.hide(); return }
    const visible = groundViewportBounds(view)
    const required = intersection(visible, source.bounds)
    if (!required) { this.hide(); return }
    const radius = windowRadius(view, visible)
    const density = Math.min(1, view.zoom, TEXTURE_LIMIT / (radius + radius))
    if (!this.cached || !contains(this.cached.bounds, required) || this.cached.density < density * MIN_CACHED_DENSITY) {
      this.bake(markingWindow(view, source.bounds, radius, density), source.paint)
    }
    if (this.image && !this.image.visible) this.image.setVisible(true)
  }

  hide(): void {
    if (this.image?.visible) this.image.setVisible(false)
  }

  invalidate(): void {
    this.cached = undefined
  }

  destroy(): void {
    this.image?.destroy()
    if (this.texture) this.scene.textures.remove(this.key)
    this.image = undefined
    this.texture = undefined
    this.source = undefined
    this.invalidate()
  }

  private ensureTexture(width: number, height: number): Phaser.Textures.CanvasTexture {
    if (this.texture) return this.texture.setSize(width, height)
    const texture = this.scene.textures.createCanvas(this.key, width, height)
    if (!texture) throw new Error('Unable to register Drift markings')
    this.texture = texture
    this.image = this.scene.add.image(0, 0, this.key).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.road)
    return texture
  }

  private bake(window: MarkingWindow, paint: ReturnType<typeof lot>): void {
    const { bounds: { left, top }, width, height, density } = window
    const texture = this.ensureTexture(width, height)
    const ctx = texture.getContext()
    const worldWidth = width / density, worldHeight = height / density
    ctx.clearRect(0, 0, width, height)
    ctx.save()
    ctx.setTransform(density, 0, 0, density, -left * density, -top * density)
    paint(ctx, { x: left + worldWidth * HALF, y: top + worldHeight * HALF },
      Math.max(worldWidth, worldHeight) * HALF + MARKING_PADDING)
    ctx.restore()
    texture.refresh()
    this.image?.setPosition(left, top).setScale(1 / density)
    this.cached = window
  }
}
