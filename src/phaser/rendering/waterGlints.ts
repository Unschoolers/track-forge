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
const MIDPOINT = .5
const UNIT_DIAMETER = 2
const FULL_TURN = Math.PI * UNIT_DIAMETER
const PATCH_ROW_SALT = 19_349_663
const WAVE = { rate: 2.45, peak: .31, drift: 1, length: 12, thickness: 3.4, minLength: .55, lengthPulse: .45, curveBias: .4, echoOpacity: .46 }
const RING = {
  speed: 1.55, diameter: 14, alpha: .46, riseRate: 8, fadePower: 1.15,
  crest: { radius: .84, width: .11 }, echo: { radius: .65, width: .09, opacity: .22 },
  light: { ambient: .74, directional: .24 },
}
const RGBA = { stride: 4, red: 0, green: 1, blue: 2, alpha: 3, max: 255 } as const
const WATER_TEXTURES = {
  wave: { key: 'trackforge-water-wavelet', width: 64, height: 24, color: { red: 232, green: 251, blue: 255 } },
  ring: { key: 'trackforge-rain-ripple', width: 48, height: 48, color: { red: 214, green: 245, blue: 255 } },
} as const

type WaterTexture = keyof typeof WATER_TEXTURES

interface WaveBand {
  readonly halfLength: number
  readonly shiftX: number
  readonly shiftY: number
  readonly curvature: number
  readonly width: number
}
const PRIMARY_CREST: WaveBand = { halfLength: .95, shiftX: -.01, shiftY: -.24, curvature: .2, width: .28 }
const SECONDARY_CREST: WaveBand = { halfLength: .5, shiftX: .28, shiftY: .49, curvature: -.19, width: .25 }

function waveBand(x: number, y: number, { halfLength, shiftX, shiftY, curvature, width }: WaveBand): number {
  const along = (x - shiftX) / halfLength
  const taper = Math.max(0, 1 - along * along)
  const across = (y - shiftY - curvature * (along * along - WAVE.curveBias)) / width
  const crossfade = Math.max(0, 1 - across * across)
  return (taper * taper) * (crossfade * crossfade)
}

// Two staggered crests give the reflection a soft, broken contour rather than
// a white rectangle. The direction is anchored in world space, not the camera.
function waveOpacity(x: number, y: number): number {
  return Math.min(1, waveBand(x, y, PRIMARY_CREST) + WAVE.echoOpacity * waveBand(x, y, SECONDARY_CREST))
}

function ringBand(radius: number, band: { readonly radius: number; readonly width: number }): number {
  const coverage = Math.max(0, 1 - Math.abs(radius - band.radius) / band.width)
  return coverage * coverage
}

function ringOpacity(x: number, y: number): number {
  const radius = Math.hypot(x, y)
  const crest = ringBand(radius, RING.crest)
  const echo = ringBand(radius, RING.echo)
  // Directional light along the expanding crest, with a quieter inner ripple.
  const light = RING.light.ambient + RING.light.directional * (x - y) / Math.SQRT2
  return Math.min(1, (crest + RING.echo.opacity * echo) * light)
}

/** Bake two tiny transparent masks once in the texture manager. */
export function waterEffectPixels(kind: WaterTexture): Uint8ClampedArray {
  const { width, height, color } = WATER_TEXTURES[kind]
  const pixels = new Uint8ClampedArray(width * height * RGBA.stride)
  const opacity = kind === 'wave' ? waveOpacity : ringOpacity
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * RGBA.stride
      const alpha = opacity((x + MIDPOINT) / width * UNIT_DIAMETER - 1, (y + MIDPOINT) / height * UNIT_DIAMETER - 1)
      pixels[offset + RGBA.red] = color.red
      pixels[offset + RGBA.green] = color.green
      pixels[offset + RGBA.blue] = color.blue
      pixels[offset + RGBA.alpha] = RGBA.max * alpha
    }
  }
  return pixels
}

function prepareWaterTexture(scene: Phaser.Scene, kind: WaterTexture): string {
  const { key, width, height } = WATER_TEXTURES[kind]
  if (scene.textures.exists(key)) return key
  const texture = scene.textures.createCanvas(key, width, height)
  if (!texture) throw new Error(`Unable to create water ${kind} texture`)
  const image = texture.context.createImageData(width, height)
  image.data.set(waterEffectPixels(kind))
  texture.context.putImageData(image, 0, 0)
  texture.refresh()
  return key
}

type Glint = Vector2 & { readonly phase: number }

function contains(bounds: WorldBounds, { x, y }: Vector2): boolean {
  return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom
}

function glintCandidates(surface: Pick<TerrainSurface, 'materialAt'>, bounds: WorldBounds, retained: readonly Glint[]): Glint[] {
  const column = Math.floor((bounds.left + bounds.right) * MIDPOINT / SPACING)
  const row = Math.floor((bounds.top + bounds.bottom) * MIDPOINT / SPACING)
  const glints: Glint[] = []
  for (let j = row - VIEW_RADIUS; j <= row + VIEW_RADIUS; j++) {
    for (let i = column - VIEW_RADIUS; i <= column + VIEW_RADIUS; i++) {
      const random = createGroundTileRandom(i, Math.imul(j, PATCH_ROW_SALT))
      const x = (i * GROUP + Math.floor(random() * GROUP) + MIDPOINT) * CELL
      const y = (j * GROUP + Math.floor(random() * GROUP) + MIDPOINT) * CELL
      if (!contains(bounds, { x, y }) || retained.some(point => point.x === x && point.y === y)) continue
      if (surface.materialAt({ x, y }) === 'water') glints.push({ x, y, phase: random() * FULL_TURN })
    }
  }
  return glints
}

/** Pick one cell per patch. The full sweep stays inside its middle half,
 * clear of the diagonal corners on both island and outer water contours.
 * Keep anchors inside the new padded visibility window so visible crests
 * never jump to another world point when the camera changes windows. */
export function waterGlintsInView(surface: Pick<TerrainSurface, 'materialAt'>, bounds: WorldBounds, previous: readonly Glint[] = []): Glint[] {
  const retained = previous.filter(point => contains(bounds, point)).slice(0, LIMIT)
  const available = LIMIT - retained.length
  if (!available) return retained
  const candidates = glintCandidates(surface, bounds, retained)
  const cx = (bounds.left + bounds.right) * MIDPOINT, cy = (bounds.top + bounds.bottom) * MIDPOINT
  const distance = ({ x, y }: Vector2) => {
    const dx = x - cx, dy = y - cy
    return dx * dx + dy * dy
  }
  if (candidates.length > available) candidates.sort((a, b) => distance(a) - distance(b)).length = available
  return retained.concat(candidates)
}

/** The existing padded terrain visibility window drives selection. Race time
 * freezes on pause. One pooled sprite per anchor stays beneath roads. */
export class WaterGlints {
  private readonly sprites: VehicleEffectSprites
  private readonly texture: string
  private points: Glint[] = []

  constructor(scene: Phaser.Scene, private readonly terrain: TerrainSurface, private readonly rain = false) {
    this.texture = prepareWaterTexture(scene, rain ? 'ring' : 'wave')
    this.sprites = new VehicleEffectSprites(scene)
  }

  updateWindow(bounds: WorldBounds): void {
    this.points = waterGlintsInView(this.terrain, bounds, this.points)
  }

  render(elapsed: number): void {
    for (const { x, y, phase } of this.points) {
      if (this.rain) {
        const age = (elapsed * RING.speed + phase) % 1
        const diameter = RING.diameter * age
        this.sprites.take(this.texture, WATER_GLINT_DEPTH).setPosition(x, y)
          .setDisplaySize(diameter, diameter).setAlpha(RING.alpha * Math.min(1, age * RING.riseRate) * (1 - age) ** RING.fadePower)
        continue
      }
      const angle = elapsed * WAVE.rate + phase
      const pulse = Math.max(0, Math.sin(angle))
      if (!pulse) continue
      this.sprites.take(this.texture, WATER_GLINT_DEPTH)
        .setPosition(x + WAVE.drift * Math.cos(angle), y)
        .setDisplaySize(WAVE.length * (WAVE.minLength + WAVE.lengthPulse * pulse), WAVE.thickness)
        .setAlpha(WAVE.peak * pulse * pulse)
    }
    this.sprites.endFrame()
  }

  destroy(): void { this.sprites.destroy() }
}
