import type { SurfaceId } from '@/domain/model'
import { createGroundTileRandom } from './groundTexture'
import { createArtCanvas } from './meadowBitmapArt'
import { smoothMaterialWeight, type RoadSurfaceBlend } from './roadSurfaceBlend'
import { ROAD_TEXTURE_SIZE as SIZE, ROAD_TEXTURE_VARIANTS } from './roadTextureVariants'
import { repeatPattern } from './terrainBitmapPrimitives'

// A single road-width patch with room beyond both ends of the transition.
// Keep a common world scale even when the pattern repeat fits a closed loop.
export const BLEND_PATCH_LENGTH = 96
const HALF = .5
const MASK_HEIGHT = SIZE * HALF
const PIXELS_PER_UNIT = SIZE / BLEND_PATCH_LENGTH
const MID = SIZE * HALF
const MASK_SALT = 0x7e1b
const CHANNELS = 4
const OPAQUE = 255
const PATCH_LIMIT = 4
const PHASE_TOLERANCE = .001
const RIPPLE = [
  { frequency: .071, strength: .047 },
  { frequency: .177, strength: .025 },
  { frequency: .393, strength: .016 },
]
const GRAIN = { persistence: .74, streak: .12, scatter: .32, patch: .083 }
const PATCH = { across: .26, bend: .2, along: .13, slant: .08 }
const PEAK = 4

/** Broken material edges, with finer grains along the length of the road.
 * All rows outside the transition are pure source material. */
export function roadBlendMask(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * MASK_HEIGHT * CHANNELS)
  const random = createGroundTileRandom(0, MASK_SALT)
  for (let x = 0; x < SIZE; x++) {
    const ripple = RIPPLE.reduce((sum, wave) => sum + Math.sin(x * wave.frequency) * wave.strength, 0)
    let streak = 0
    for (let y = 0; y < MASK_HEIGHT; y++) {
      const t = y / (MASK_HEIGHT - 1)
      streak = streak * GRAIN.persistence + (random() - HALF) * GRAIN.streak
      const patch = Math.sin(x * PATCH.across + Math.sin(y * PATCH.bend)) * Math.cos(y * PATCH.along + x * PATCH.slant)
      const grain = (random() - HALF) * GRAIN.scatter + streak + ripple + patch * GRAIN.patch
      const mix = Math.min(1, Math.max(0, t + grain * PEAK * t * (1 - t)))
      pixels[(y * SIZE + x) * CHANNELS + CHANNELS - 1] = OPAQUE * smoothMaterialWeight(mix)
    }
  }
  return pixels
}

let mask: HTMLCanvasElement | undefined
function blendMask(): HTMLCanvasElement {
  if (mask) return mask
  const { canvas, context } = createArtCanvas(SIZE, MASK_HEIGHT)
  const image = context.createImageData(SIZE, MASK_HEIGHT)
  image.data.set(roadBlendMask())
  context.putImageData(image, 0, 0)
  mask = canvas
  return canvas
}

interface Patch {
  readonly center: number
  readonly blend: RoadSurfaceBlend
  readonly pattern: CanvasPattern
}

/** Neighboring tiles often cover the same join. Keep at most 1 MiB of
 * immutable pattern snapshots per active layer, independent of path length. */
export function roadBlendPainter(repeat: number, translucent = false) {
  const strip = repeat * ROAD_TEXTURE_VARIANTS
  const patches: Patch[] = []
  // Reuse one temporary mask for translucent materials. Adding the weighted
  // premultiplied inks preserves alpha at both pure ends of the patch.
  let inverse: ReturnType<typeof createArtCanvas> | undefined
  return (patterns: Record<SurfaceId, CanvasPattern>, blend: RoadSurfaceBlend, distance: number): CanvasPattern => {
    const center = ((distance - blend.offset) % strip + strip) % strip
    const { before, after, radius } = blend
    const cached = patches.find(patch => patch.blend.before === before && patch.blend.after === after &&
      patch.blend.radius === radius && Math.abs(patch.center - center) < PHASE_TOLERANCE)
    if (cached) return cached.pattern
    const { canvas, context } = createArtCanvas(SIZE)
    const height = radius * PIXELS_PER_UNIT / HALF
    const half = height * HALF
    context.fillStyle = '#fff'
    context.fillRect(0, MID + half - 1, SIZE, MID)
    context.drawImage(blendMask(), 0, MID - half, SIZE, height)
    if (translucent) inverse ??= createArtCanvas(SIZE)
    if (inverse) {
      const target = inverse.context
      target.globalCompositeOperation = 'copy'
      target.fillStyle = '#fff'
      target.fillRect(0, 0, SIZE, SIZE)
      target.globalCompositeOperation = 'destination-out'
      target.drawImage(canvas, 0, 0)
      target.globalCompositeOperation = 'source-in'
      paintStrip(target, patterns[before], center, repeat)
    }
    context.globalCompositeOperation = 'source-in'
    paintStrip(context, patterns[after], center, repeat)
    if (inverse) {
      context.globalCompositeOperation = 'lighter'
      context.drawImage(inverse.canvas, 0, 0)
    } else {
      context.globalCompositeOperation = 'destination-over'
      paintStrip(context, patterns[before], center, repeat)
    }
    const pattern = repeatPattern(context, canvas)
    if (patches.length === PATCH_LIMIT) patches.shift()
    patches.push({ center, blend, pattern })
    return pattern
  }
}

function paintStrip(context: CanvasRenderingContext2D, pattern: CanvasPattern, center: number, repeat: number) {
  pattern.setTransform({ d: repeat / BLEND_PATCH_LENGTH, f: MID - center * PIXELS_PER_UNIT })
  context.fillStyle = pattern
  context.fillRect(0, 0, SIZE, SIZE)
}
