import type { SurfaceWeathering } from '@/domain/race/weather'
import { createRainRandom } from './raceWeather'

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
  for (let y = 0; y < height; y += spacing) {
    for (let x = 0; x < width; x += spacing) {
      if (random() < (prop ? .25 : options.surface === 'ground' ? .25 : .30)) continue
      patches.push({
        x: area.x + x + random() * Math.min(spacing, width - x),
        y: area.y + y + random() * Math.min(spacing, height - y),
        radiusX: spacing * (prop ? .40 + random() * .55 : .75 + random() * .65),
        radiusY: spacing * (prop ? .22 + random() * .30 : .45 + random() * .40),
        angle: (random() - .5) * 1.6,
        opacity: .52 + random() * .43,
      })
    }
  }
  return patches
}

/** A few broad, softly feathered banks per cached ground tile. Their support
 * stays inside the tile so neighboring variants cannot create hard seams. */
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
function paintSnowBase(context: CanvasRenderingContext2D, patch: MaterialPatch, night: boolean, strength: number, scaleX = 1, scaleY = 1): void {
  const color = night ? '155,183,211' : '225,239,248'
  const opacity = patch.opacity * strength
  context.save()
  context.translate(patch.x, patch.y)
  context.rotate(patch.angle)
  context.scale(patch.radiusX * scaleX, patch.radiusY * scaleY)
  const gradient = context.createRadialGradient(0, 0, .12, 0, 0, 1)
  gradient.addColorStop(0, 'rgba(' + color + ',' + opacity + ')')
  gradient.addColorStop(.68, 'rgba(' + color + ',' + opacity * .85 + ')')
  gradient.addColorStop(1, 'rgba(' + color + ',0)')
  context.fillStyle = gradient
  context.fillRect(-1, -1, 2, 2)
  context.restore()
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
  // Four separate authored deposits in the supplied 1254px atlas. Crop each
  // quadrant with its transparent gutter to avoid sampling neighboring shapes.
  const cells = [
    [0, 90, 620, 520], [620, 90, 634, 520],
    [0, 750, 630, 380], [700, 750, 500, 380],
  ] as const
  const patches = materialPatches(area, options)
  if (options.surface === 'ground') {
    for (const bank of groundSnowBanks(area, options.seed)) paintSnowBase(context, bank, options.night, 1)
  }
  for (const patch of patches) {
    if (options.surface === 'prop') paintSnowBase(context, patch, options.night, 1, 1.25, 1.45)
    else paintSnowBase(context, patch, options.night, options.surface === 'ground' ? .35 : .65)
  }
  for (const [index, patch] of patches.entries()) {
    const [x, y, width, height] = cells[index % cells.length]!
    context.save()
    context.translate(patch.x, patch.y)
    context.rotate(patch.angle)
    context.globalAlpha *= patch.opacity * (options.night ? .7 : 1)
    context.drawImage(options.snowImage, x, y, width, height, -patch.radiusX, -patch.radiusY, patch.radiusX * 2, patch.radiusY * 2)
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
