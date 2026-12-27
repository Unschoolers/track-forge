import type Phaser from 'phaser'
import { WORLD_ELEVATION } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { createGroundTileRandom, type WorldBounds } from '@/presentation/environments/groundTexture'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { VehicleEffectSprites } from './vehicleEffectSprites'

const CELL = WORLD_ELEVATION.cellSize
const GROUP = 3
const SPACING = CELL * GROUP
const LIMIT = 12
const VIEW_RADIUS = 6
export const WATER_GLINT_DEPTH = WORLD_RENDER_DEPTH.terrain + 0.5
const WAVE = { rate: 3.4, peak: 0.44, drift: 2, length: 8, thickness: 1.15 }
const RING_KEY = 'trackforge-rain-ring'
const RING = { size: 32, radius: 14, speed: 1.55, diameter: 14, alpha: .42, width: 2.4 }

function prepareRainRing(scene: Phaser.Scene): void {
  if (scene.textures.exists(RING_KEY)) return
  const texture = scene.textures.createCanvas(RING_KEY, RING.size, RING.size)
  if (!texture) throw new Error('Unable to create water ripple')
  const ctx = texture.context
  const centre = RING.size / 2
  ctx.lineWidth = RING.width
  ctx.strokeStyle = '#d4f5ff'
  ctx.beginPath()
  ctx.arc(centre, centre, RING.radius, 0, Math.PI * 2)
  ctx.stroke()
  texture.refresh()
}

type Glint = Vector2 & { readonly phase: number }

/** Pick one cell per patch. The full sweep stays inside its middle half,
 * clear of the diagonal corners on both island and outer water contours. */
export function waterGlintsInView(surface: Pick<TerrainSurface, 'materialAt'>, bounds: WorldBounds): Glint[] {
  const cx = (bounds.left + bounds.right) / 2, cy = (bounds.top + bounds.bottom) / 2
  const column = Math.floor(cx / SPACING), row = Math.floor(cy / SPACING)
  const glints: Glint[] = []
  for (let j = row - VIEW_RADIUS; j <= row + VIEW_RADIUS; j++) {
    for (let i = column - VIEW_RADIUS; i <= column + VIEW_RADIUS; i++) {
      const random = createGroundTileRandom(i, Math.imul(j, 19349663))
      const x = (i * GROUP + Math.floor(random() * GROUP) + 0.5) * CELL
      const y = (j * GROUP + Math.floor(random() * GROUP) + 0.5) * CELL
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) continue
      if (surface.materialAt({ x, y }) === 'water') glints.push({ x, y, phase: random() * Math.PI * 2 })
    }
  }
  const distance = ({ x, y }: Vector2) => (x - cx) ** 2 + (y - cy) ** 2
  if (glints.length > LIMIT) glints.sort((a, b) => distance(a) - distance(b)).length = LIMIT
  return glints
}

/** The existing terrain visibility window drives selection. Race time freezes
 * on pause. Reusing Phaser's white texture keeps all highlights below roads. */
export class WaterGlints {
  private readonly sprites: VehicleEffectSprites
  private points: Glint[] = []

  constructor(scene: Phaser.Scene, private readonly terrain: TerrainSurface, private readonly rain = false) {
    if (rain) prepareRainRing(scene)
    this.sprites = new VehicleEffectSprites(scene)
  }

  updateWindow(bounds: WorldBounds): void {
    this.points = waterGlintsInView(this.terrain, bounds)
  }

  render(elapsed: number): void {
    for (const { x, y, phase } of this.points) {
      if (this.rain) {
        const age = (elapsed * RING.speed + phase) % 1
        const diameter = RING.diameter * age
        this.sprites.take(RING_KEY, WATER_GLINT_DEPTH).setPosition(x, y)
          .setDisplaySize(diameter, diameter).setAlpha(RING.alpha * (1 - age))
        continue
      }
      const angle = elapsed * WAVE.rate + phase
      const pulse = Math.max(0, Math.sin(angle))
      if (!pulse) continue
      this.sprites.take('__WHITE', WATER_GLINT_DEPTH)
        .setPosition(x + WAVE.drift * Math.cos(angle), y)
        .setDisplaySize(WAVE.length * pulse, WAVE.thickness)
        .setAlpha(WAVE.peak * pulse * pulse)
    }
    this.sprites.endFrame()
  }

  destroy(): void { this.sprites.destroy() }
}
