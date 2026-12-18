const DEFAULT_HUE = 215
const SAMPLE_SIZE = 40
const CHANNEL_MAX = 255
const CHANNELS = 4
const BLUE = 2
const ALPHA = 3
const OUTFIT_START = .3
const BIN_WIDTH = 15
const BIN_CENTER = Math.floor(BIN_WIDTH / 2)
const CIRCLE = 360
const SECTOR = 60
const BIN_COUNT = CIRCLE / BIN_WIDTH
const MIN_OPACITY = .6
const MIN_CHROMA = .19
const MIN_SATURATION = .48
const SKIN_START = 10
const SKIN_END = 34
const SKIN_LIMIT = .83
const hues = new Map<string, number>()

function colorSector(red: number, green: number, blue: number, peak: number, chroma: number): number {
  const GREEN_SECTOR = 2
  const BLUE_SECTOR = 4
  if (peak === red) return (green - blue) / chroma
  if (peak === green) return (blue - red) / chroma + GREEN_SECTOR
  return (red - green) / chroma + BLUE_SECTOR
}

/** Weight vivid clothing above outlines, skin and transparent padding. */
export function racerSampleHue(pixels: ArrayLike<number>): number {
  const bins = new Array<number>(BIN_COUNT).fill(0)
  for (let i = 0; i + CHANNELS <= pixels.length; i += CHANNELS) {
    const r = pixels[i] ?? 0
    const g = pixels[i + 1] ?? 0
    const b = pixels[i + BLUE] ?? 0
    const alpha = pixels[i + ALPHA] ?? 0
    if (alpha < MIN_OPACITY * CHANNEL_MAX) continue
    const peak = Math.max(r, g, b)
    const chroma = peak - Math.min(r, g, b)
    if (chroma < MIN_CHROMA * CHANNEL_MAX || chroma / peak < MIN_SATURATION) continue
    const hue = (colorSector(r, g, b, peak, chroma) * SECTOR + CIRCLE) % CIRCLE
    if (hue >= SKIN_START && hue < SKIN_END && chroma / peak < SKIN_LIMIT) continue
    const bin = Math.floor(hue / BIN_WIDTH)
    bins[bin] = (bins[bin] ?? 0) + alpha * chroma * chroma
  }
  const score = Math.max(...bins)
  return score ? bins.indexOf(score) * BIN_WIDTH + BIN_CENTER : DEFAULT_HUE
}

function sampleImage(image: HTMLImageElement): number {
  const canvas = image.ownerDocument.createElement('canvas')
  canvas.width = canvas.height = SAMPLE_SIZE
  const context = canvas.getContext('2d')
  if (!context) return DEFAULT_HUE
  // Prefer the outfit over hair and helmets.
  const top = Math.floor(SAMPLE_SIZE * OUTFIT_START)
  context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
  return racerSampleHue(context.getImageData(0, top, SAMPLE_SIZE, SAMPLE_SIZE - top).data)
}

export function applyRacerTint(image: HTMLImageElement, tile: HTMLElement): void {
  const apply = () => {
    if (!image.naturalWidth) return
    const url = new URL(image.currentSrc || image.src, image.ownerDocument.baseURI)
    if (url.origin !== image.ownerDocument.location.origin || !['http:', 'https:'].includes(url.protocol)) return
    const hue = hues.get(url.href) ?? sampleImage(image)
    hues.set(url.href, hue)
    tile.style.setProperty('--racer-hue', String(hue))
  }
  if (image.complete && image.naturalWidth) apply()
  else image.addEventListener('load', apply, { once: true })
}
