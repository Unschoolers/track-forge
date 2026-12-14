import type { SurfaceWeathering } from '@/domain/race/weather'
import { createRainRandom } from './raceWeather'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'

export interface MaterialArea {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
export interface SnowDepositTransform {
  /** Rotation around the sprite cell center, in radians. */
  readonly angle: number
  /** Offsets as fractions of the sprite cell size. */
  readonly offsetX: number
  readonly offsetY: number
  readonly opacity: number
}

export interface MaterialOptions {
  readonly night: boolean
  readonly surface: 'road' | 'prop' | 'ground'
  readonly seed?: number
  readonly snowTransform?: SnowDepositTransform
  readonly snowImage?: CanvasImageSource
}

export interface MaterialPatch {
  readonly x: number
  readonly y: number
  readonly radiusX: number
  readonly radiusY: number
  readonly angle: number
  readonly opacity: number
}

/** Presentation only. Bounded, seeded patches, shared by world and sprite materials. */
export function materialPatches(area: MaterialArea, options: MaterialOptions): readonly MaterialPatch[] {
  const { width, height } = area
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height)) return []
  const prop = options.surface === 'prop'
  // Whole-pixel spacing prevents accumulated fractional steps from creating a phantom edge cell.
  const spacing = Math.ceil(Math.max(Math.max(width, height) / 46, prop ? Math.max(12, Math.min(width, height) / 6) : 22))
  const random = createRainRandom(options.seed ?? 0x61c88647)
  const patches: MaterialPatch[] = []
  const skipProbability = options.surface === 'road' ? .30 : .25
  const radiusX = prop ? .40 : .75
  const rangeX = prop ? .55 : .65
  const radiusY = prop ? .22 : .45
  const rangeY = prop ? .30 : .40
  for (let y = 0; y < height; y += spacing) {
    for (let x = 0; x < width; x += spacing) {
      if (random() < skipProbability) continue
      patches.push({
        x: area.x + x + random() * Math.min(spacing, width - x),
        y: area.y + y + random() * Math.min(spacing, height - y),
        radiusX: spacing * (radiusX + random() * rangeX),
        radiusY: spacing * (radiusY + random() * rangeY),
        angle: (random() - .5) * 1.6,
        opacity: .52 + random() * .43,
      })
    }
  }
  return patches
}

/** Broad authored-stamp placements; groundSnowDetail constrains the full
 * rotated image footprint before drawing. */
export function groundSnowBanks(area: MaterialArea, seed = 0x61c88647): readonly MaterialPatch[] {
  const size = Math.min(area.width, area.height)
  if (!(size > 0) || !Number.isFinite(area.width + area.height)) return []
  const random = createRainRandom(seed ^ 0x5b1d3f27)
  return Array.from({ length: 4 }, (_, index) => ({
    x: area.x + area.width * (.25 + (index % 2) * .5 + (random() - .5) * .04),
    y: area.y + area.height * (.25 + Math.floor(index / 2) * .5 + (random() - .5) * .04),
    radiusX: size * (.19 + random() * .035),
    radiusY: size * (.14 + random() * .06),
    angle: random() * Math.PI,
    opacity: .70 + random() * .23,
  }))
}

/** Restore the soft coverage that existed before the authored atlas. The
 * artwork adds surface detail, but its transparent gutters cannot erase snow. */
function paintSnowBase(context: CanvasRenderingContext2D, patch: MaterialPatch, night: boolean, { strength, scaleX = 1, scaleY = 1 }: {
  strength: number
  scaleX?: number | undefined
  scaleY?: number | undefined
}): void {
  const color = night ? '155,183,211' : '225,239,248'
  const opacity = patch.opacity * strength
  context.save()
  context.translate(patch.x, patch.y)
  context.rotate(patch.angle)
  context.scale(patch.radiusX * scaleX, patch.radiusY * scaleY)
  const gradient = context.createRadialGradient(0, 0, .12, 0, 0, 1)
  gradient.addColorStop(0, `rgba(${color},${opacity})`)
  gradient.addColorStop(.68, `rgba(${color},${opacity * .85})`)
  gradient.addColorStop(1, `rgba(${color},0)`)
  context.fillStyle = gradient
  context.fillRect(-1, -1, 2, 2)
  context.restore()
}

/** Keep the complete rotated support inside the tile. The uniform snow base
 * is the only layer touching an edge, regardless of the selected variant. */
export function groundSnowDetail(area: MaterialArea, options: MaterialOptions): readonly MaterialPatch[] {
  const patches = [
    ...groundSnowBanks(area, options.seed).map(patch => ({
      ...patch, radiusX: patch.radiusX * .7, radiusY: patch.radiusY * .7,
    })),
    ...materialPatches(area, options).map(patch => ({
      ...patch, radiusX: patch.radiusX * .9, radiusY: patch.radiusY * .9,
    })),
  ]
  return patches.flatMap(patch => {
    // Preserve the aspect ratio of the square atlas cells instead of flattening heaps.
    const halfSize = Math.sqrt(patch.radiusX * patch.radiusY)
    const radius = Math.SQRT2 * halfSize + 2
    if (area.width <= radius * 2 || area.height <= radius * 2) return []
    return [{
      ...patch, radiusX: halfSize, radiusY: halfSize,
      x: Math.max(area.x + radius, Math.min(area.x + area.width - radius, patch.x)),
      y: Math.max(area.y + radius, Math.min(area.y + area.height - radius, patch.y)),
    }]
  })
}

/** Compact contact footprint, offset away from the same sun as the terrain.
 * The support stays well inside the rotated stamp's seam-safe bounds. */
export function snowContactShadow(patch: MaterialPatch, night: boolean, road = false) {
  const radius = Math.sqrt(patch.radiusX * patch.radiusY) * (road ? .85 : 1)
  const direction = WORLD_LIGHTING.sunShadowDirection
  return {
    x: patch.x + radius * .24 * direction.x,
    y: patch.y + radius * .24 * direction.y,
    radiusX: radius * .83,
    radiusY: radius * .60,
    angle: Math.atan2(direction.y, direction.x),
    opacity: patch.opacity * (night ? .24 : .47) * (road ? .7 : 1),
  }
}

function paintContactShadow(context: CanvasRenderingContext2D, patch: MaterialPatch, night: boolean, road: boolean): void {
  const shadow = snowContactShadow(patch, night, road)
  context.save()
  context.translate(shadow.x, shadow.y)
  context.rotate(shadow.angle)
  context.scale(shadow.radiusX, shadow.radiusY)
  const gradient = context.createRadialGradient(0, 0, .08, 0, 0, 1)
  const color = night ? '18,28,42' : '43,54,66'
  gradient.addColorStop(0, `rgba(${color},${shadow.opacity})`)
  gradient.addColorStop(.62, `rgba(${color},${shadow.opacity * .68})`)
  gradient.addColorStop(1, `rgba(${color},0)`)
  context.fillStyle = gradient
  context.fillRect(-1, -1, 2, 2)
  context.restore()
}

/** Road contact shadows are appearance-only: call after sampling snow alpha,
 * under the existing artwork, within the same road mask clip. */
export function paintRoadSnowContactShadows(context: CanvasRenderingContext2D, area: MaterialArea, options: MaterialOptions): void {
  context.save()
  try {
    context.globalCompositeOperation = 'destination-over'
    for (const patch of materialPatches(area, options)) paintContactShadow(context, patch, options.night, true)
  } finally { context.restore() }
}

type MaterialPainter = (context: CanvasRenderingContext2D, area: MaterialArea, options: MaterialOptions) => void

function paintSnow(context: CanvasRenderingContext2D, area: MaterialArea, options: MaterialOptions): void {
  if (!options.snowImage) throw new Error('Snow deposit artwork is not loaded')
  const transform = options.surface === 'prop' ? options.snowTransform : undefined
  if (transform) {
    const cx = area.x + area.width / 2, cy = area.y + area.height / 2
    context.translate(cx + area.width * transform.offsetX, cy + area.height * transform.offsetY)
    context.rotate(transform.angle)
    context.translate(-cx, -cy)
    context.globalAlpha *= transform.opacity
  }
  // The cleaned 512px atlas contains sixteen padded 128px square cells.
  const variantOffset = (options.seed ?? 0) >>> 0
  const ground = options.surface === 'ground'
  const road = options.surface === 'road'
  const patches = ground ? groundSnowDetail(area, options) : materialPatches(area, options)
  paintSnowUndercoat(context, area, options, patches)
  stampSnowAtlas(context, options.snowImage, patches, { night: options.night, road, variantOffset })
}

function paintSnowUndercoat(context: CanvasRenderingContext2D, area: MaterialArea, options: MaterialOptions, patches: readonly MaterialPatch[]): void {
  if (options.surface === 'ground') {
    // Neutral continuous undercoat, with localized shadows beneath the artwork.
    context.fillStyle = options.night ? 'rgba(145,166,184,.80)' : 'rgba(238,242,245,.80)'
    context.fillRect(area.x, area.y, area.width, area.height)
  }
  for (const patch of patches) {
    if (options.surface === 'ground') paintContactShadow(context, patch, options.night, false)
    else if (options.surface === 'prop') paintSnowBase(context, patch, options.night, { strength: 1, scaleX: 1.25, scaleY: 1.45 })
    else if (options.surface === 'road') paintSnowBase(context, patch, options.night, { strength: .10, scaleX: .85, scaleY: .85 })
  }
}

function stampSnowAtlas(
  context: CanvasRenderingContext2D, image: CanvasImageSource, patches: readonly MaterialPatch[],
  { night, road, variantOffset }: { night: boolean; road: boolean; variantOffset: number },
): void {
  const cellSize = 128
  const lightAlpha = night ? .7 : 1
  const roadAlpha = road ? .85 : 1
  for (const [index, patch] of patches.entries()) {
    const cell = (index + variantOffset) % 16
    const x = cell % 4 * cellSize
    const y = Math.floor(cell / 4) * cellSize
    context.save()
    context.translate(patch.x, patch.y)
    context.rotate(patch.angle)
    context.globalAlpha *= patch.opacity * lightAlpha * roadAlpha
    const radius = Math.sqrt(patch.radiusX * patch.radiusY) * (road ? .85 : 1)
    context.drawImage(image, x, y, cellSize, cellSize, -radius, -radius, radius * 2, radius * 2)
    context.restore()
  }
}

function paintWet(context: CanvasRenderingContext2D, area: MaterialArea, options: MaterialOptions): void {
  context.fillStyle = options.night ? 'rgba(18,32,47,.15)' : 'rgba(22,38,53,.17)'
  context.fillRect(area.x, area.y, area.width, area.height)
  const shine = context.createLinearGradient(area.x, area.y, area.x + area.width, area.y + area.height)
  shine.addColorStop(0, 'rgba(164,199,225,.20)')
  shine.addColorStop(.35, 'rgba(164,199,225,.03)')
  shine.addColorStop(1, 'rgba(164,199,225,0)')
  context.fillStyle = shine
  context.fillRect(area.x, area.y, area.width, area.height)
}

const MATERIALS: Readonly<Record<SurfaceWeathering, MaterialPainter>> = {
  none: () => {},
  wet: paintWet,
  snow: paintSnow,
}

/** The caller owns geometry, clipping and caching; materials own only the finish.
 * Use source-atop for artwork, a geometry clip for road overlays. */
export function applyMaterial(context: CanvasRenderingContext2D, material: SurfaceWeathering, area: MaterialArea, options: MaterialOptions): void {
  if (material === 'none') return
  context.save()
  try {
    context.beginPath()
    context.rect(area.x, area.y, area.width, area.height)
    context.clip()
    MATERIALS[material](context, area, options)
  } finally {
    context.restore()
  }
}
