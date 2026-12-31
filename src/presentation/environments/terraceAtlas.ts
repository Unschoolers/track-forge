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

const ROWS_PER_SLICE = 24
const GRAIN = { channels: 4, blue: 2, alpha: 3, soft: .815, contrast: .37, patch: 7, mottling: .3 }

// Pigment flecks break up the large painted planes.
// One pass on the small CPU canvas before it is registered with Phaser.
function* weatherSheet({ ctx, random }: Brush): Generator<void> {
  const { width, height } = ctx.canvas
  const image = ctx.getImageData(0, 0, width, height)
  const pixels = image.data
  const stains = new Float32Array(width)
  for (let row = 0; row < height; row += ROWS_PER_SLICE) {
    weatherRows(pixels, stains, random, row, Math.min(height, row + ROWS_PER_SLICE))
    yield
  }
  ctx.putImageData(image, 0, 0)
}

// Retain the column history and RNG across slices, including transparent gaps.
function weatherRows(pixels: Uint8ClampedArray, stains: Float32Array, random: Brush['random'], start: number, end: number): void {
  const { channels, blue, alpha, soft, contrast, patch, mottling } = GRAIN
  const stride = stains.length * channels
  for (let offset = start * stride; offset < end * stride; offset += stride) {
    for (let column = 0; column < stains.length; column++) {
      const i = offset + column * channels
      if (!pixels[i + alpha]) continue
      const previous = stains[column] ?? 0
      const grain = random()
      const value = previous + ((grain - HALF) - previous) / patch
      stains[column] = value
      const light = soft + contrast * grain + value * mottling
      pixels[i] = (pixels[i] ?? 0) * light
      pixels[i + 1] = (pixels[i + 1] ?? 0) * light
      pixels[i + blue] = (pixels[i + blue] ?? 0) * light
    }
  }
}

// Reveal the actual summit material through the top of the face. The
// contact shadow belongs at the foot, with a soft falloff onto the verge.
function joinSummit(ctx: CanvasRenderingContext2D): void {
  const { period, strip } = TERRACE_SHEET
  const stops = { edge: .08, face: .21, lower: .49, foot: .84 }
  const blend = ctx.createLinearGradient(0, 0, 0, strip)
  blend.addColorStop(0, '#ffffff00')
  blend.addColorStop(stops.edge, '#ffffff2a')
  blend.addColorStop(stops.face, '#ffffff')
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = blend
  ctx.fillRect(0, 0, period, strip)
  ctx.globalCompositeOperation = 'source-over'
  const shadow = ctx.createLinearGradient(0, 0, 0, strip)
  shadow.addColorStop(stops.lower, '#0c142100')
  shadow.addColorStop(stops.foot, '#080e2080')
  shadow.addColorStop(1, '#0c142100')
  ctx.fillStyle = shadow
  ctx.fillRect(0, 0, period, strip)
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
  if (upper) joinSummit(ctx)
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
  const stops = { edge: .14, upper: .4, lower: .81 }
  gradient.addColorStop(stops.edge, '#0b1b3114')
  gradient.addColorStop(stops.upper, '#0b1b3199')
  gradient.addColorStop(stops.lower, '#0a1222b8')
  gradient.addColorStop(1, '#09132300')
  ctx.fillStyle = gradient
  for (let i = 0; i <= range; i++) {
    ctx.globalAlpha = i / range
    ctx.fillRect(shade + i - HALF, details, 1, size)
  }
  ctx.globalAlpha = 1
}

// One immutable CPU sheet per document (1.66 MiB). Phaser still owns and
// releases each race's GPU texture. Publish only complete sheets so cancelling
// preload never exposes unfinished paint to the synchronous scene path.
const sheets = new WeakMap<Document, { environment: TrackEnvironmentId; night: boolean; canvas: HTMLCanvasElement }>()

export function* prepareTerrainTerraceArt(environment: TrackEnvironmentId, night: boolean): Generator<void, HTMLCanvasElement> {
  const cached = sheets.get(document)
  if (cached?.environment === environment && cached.night === night) return cached.canvas
  const { width, height, density, inset, details, step, size, last } = TERRACE_SHEET
  const { context: ctx, canvas } = createArtCanvas(width * density, height * density, { willReadFrequently: true })
  ctx.scale(density, density)
  const brush = { ctx, random: createGroundTileRandom(SEED.season, SEED.salt), night }
  const painter = PAINTERS[environment]
  paintStrip(brush, painter, false)
  yield
  paintStrip(brush, painter, true)
  yield
  for (let i = 0; i <= last; i++) {
    ctx.save()
    ctx.translate(inset + i * step + size * HALF, details + size * HALF)
    ctx.beginPath()
    ctx.rect(-size * HALF, -size * HALF, size, size)
    ctx.clip()
    painter.detail(brush, i, i === last)
    ctx.restore()
    yield
  }
  if (!night) paintShade(ctx)
  yield* weatherSheet(brush)
  sheets.set(document, { environment, night, canvas })
  return canvas
}

export function terrainTerraceArt(environment: TrackEnvironmentId, night: boolean): HTMLCanvasElement {
  const work = prepareTerrainTerraceArt(environment, night)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}
