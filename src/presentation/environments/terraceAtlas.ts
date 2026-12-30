import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { createGroundTileRandom } from './groundTexture'
import { createArtCanvas } from './meadowBitmapArt'
import { paintMeadowStrip } from './meadow/terraceArt'
import { paintTerraceDetail } from './meadow/terraceGardens'
import { cityStrip, cityDetail } from './cityscape/terraceArt'
import { desertStrip, desertDetail } from './desert/terraceArt'
import { roomStrip, roomDetail } from './kidsRoom/terraceArt'
import { TERRACE_SHEET, type TerraceBrush as Brush } from './terraceBrush'

const HALF = .5
const SEED = { season: 97541, salt: 1241 }
interface Painter {
  edge(brush: Brush, upper: boolean): void
  detail(brush: Brush, frame: number, last: boolean): void
}
const PAINTERS: Record<TrackEnvironmentId, Painter> = {
  grass: { edge: paintMeadowStrip, detail: paintTerraceDetail },
  cityscape: { edge: cityStrip, detail: cityDetail },
  desert: { edge: desertStrip, detail: desertDetail },
  'kids-room': { edge: roomStrip, detail: roomDetail },
}

const GRAIN = { channels: 4, blue: 2, alpha: 3, soft: .815, contrast: .37, patch: 7, mottling: .3 }

// Pigment flecks break up the large painted planes.
// One pass on the small CPU canvas before it is registered with Phaser.
function weatherSheet({ ctx, random }: Brush): void {
  const { width, height } = ctx.canvas
  const image = ctx.getImageData(0, 0, width, height)
  const pixels = image.data
  const { channels, blue, alpha, soft, contrast, patch, mottling } = GRAIN
  const stains = new Float32Array(width)
  for (let i = 0; i < pixels.length; i += channels) {
    if (!pixels[i + alpha]) continue
    const column = (i / channels) % width
    const previous = stains[column] ?? 0
    const grain = random()
    const value = previous + ((grain - HALF) - previous) / patch
    stains[column] = value
    const light = soft + contrast * grain + value * mottling
    pixels[i] = (pixels[i] ?? 0) * light
    pixels[i + 1] = (pixels[i + 1] ?? 0) * light
    pixels[i + blue] = (pixels[i + blue] ?? 0) * light
  }
  ctx.putImageData(image, 0, 0)
}

function paintStrip(brush: Brush, painter: Painter, upper: boolean): void {
  const { ctx } = brush
  const { inset, period, strip, bank, outcrop } = TERRACE_SHEET
  const top = upper ? outcrop : bank
  ctx.save()
  ctx.translate(inset, top)
  ctx.beginPath()
  ctx.rect(0, 0, period, strip)
  ctx.clip()
  painter.edge(brush, upper)
  ctx.restore()
  // Wrapped gutters keep linear filtering from pulling a clear seam into the ribbon.
  const d = TERRACE_SHEET.density
  ctx.drawImage(ctx.canvas, period * d, top * d, inset * d, strip * d, 0, top, inset, strip)
  ctx.drawImage(ctx.canvas, inset * d, top * d, inset * d, strip * d, inset + period, top, inset, strip)
}

// The unused gutter after the last cutout holds a light-to-shadow ramp.
// Interpolate its horizontal coordinate along the wall using the world sun.
function paintShade(ctx: CanvasRenderingContext2D): void {
  const { shade, range, details, size } = TERRACE_SHEET
  const gradient = ctx.createLinearGradient(0, details, 0, details + size)
  gradient.addColorStop(0, '#08152300')
  const stops = { upper: .24, lower: .79 }
  gradient.addColorStop(stops.upper, '#0b1b31ad')
  gradient.addColorStop(stops.lower, '#0a1222b8')
  gradient.addColorStop(1, '#09132300')
  ctx.fillStyle = gradient
  for (let i = 0; i <= range; i++) {
    ctx.globalAlpha = i / range
    ctx.fillRect(shade + i - HALF, details, 1, size)
  }
  ctx.globalAlpha = 1
}

export function terrainTerraceArt(environment: TrackEnvironmentId, night: boolean): HTMLCanvasElement {
  const { width, height, density, inset, details, step, size, last } = TERRACE_SHEET
  const { context: ctx, canvas } = createArtCanvas(width * density, height * density, { willReadFrequently: true })
  ctx.scale(density, density)
  const brush = { ctx, random: createGroundTileRandom(SEED.season, SEED.salt), night }
  const painter = PAINTERS[environment]
  paintStrip(brush, painter, false)
  paintStrip(brush, painter, true)
  for (let i = 0; i <= last; i++) {
    ctx.save()
    ctx.translate(inset + i * step + size * HALF, details + size * HALF)
    ctx.beginPath()
    ctx.rect(-size * HALF, -size * HALF, size, size)
    ctx.clip()
    painter.detail(brush, i, i === last)
    ctx.restore()
  }
  if (!night) paintShade(ctx)
  weatherSheet(brush)
  return canvas
}
