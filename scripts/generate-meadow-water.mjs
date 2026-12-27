// Offline-only material generator. Requires ImageMagick with WebP support:
// node scripts/generate-meadow-water.mjs
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const SIZE = 1024
const HALF = .5
const LCG = { seed: 42_939_623, multiplier: 1_664_525, increment: 1_013_904_223, range: 0x1_0000_0000 }
const LATTICES = {
  broad: { width: 9, height: 8 }, depth: { width: 23, height: 21 }, warp: { width: 12, height: 11 },
  wave: { width: 39, height: 66 }, fine: { width: 105, height: 150 }, grain: { width: 256, height: 300 },
}
const FLOW = { waveWarp: .024, fineWarp: .014, depthMix: .36, depthWarp: .07, crossU: .37, crossV: .61 }
const QUILT = {
  sourceSize: 512, grid: 5, seed: 921_483_757,
  angleRange: 1.38, scaleMin: .88, scaleRange: .34,
  blendStart: .23, blendRange: .54, authoredMix: .58,
}
const DEPTH = { start: .12, range: .76, greenStart: .54, greenRange: .46, variationStart: .27, variationRange: .73 }
const HERMITE = { quadratic: 3, cubic: -2 }
const LIGHT = {
  crest: { start: .54, range: .46 },
  sheen: { ambient: .4, variation: .6 },
  peak: { start: .58, range: .42, ambient: .25, variation: .75 },
  sparkle: { start: .82, range: .18, grainStart: .48, grainRange: .52, ambient: .3, variation: .7 },
  shadeStart: .39,
}
// Reflect the original Meadow diffuse material's dark emerald/teal palette.
const CHANNELS = [
  { base: 1, depth: 15, verdigris: 37, sheen: 8, peak: 8, sparkle: 20, shade: 0, grain: 1 },
  { base: 38, depth: 94, verdigris: 37, sheen: 12, peak: 12, sparkle: 18, shade: 8, grain: 2 },
  { base: 40, depth: 43, verdigris: -17, sheen: 11, peak: 11, sparkle: 24, shade: 4, grain: 2 },
]
const WEBP_QUALITY = '94'

function seededRandom(seed = LCG.seed) {
  let state = seed
  return () => {
    state = (Math.imul(state, LCG.multiplier) + LCG.increment) >>> 0
    return state / LCG.range
  }
}

const mix = (a, b, t) => a + (b - a) * t
const smooth = t => t * t * (HERMITE.quadratic + HERMITE.cubic * t)
const ramp = (value, start, range) => smooth(Math.min(1, Math.max(0, (value - start) / range)))

/** The wrapped interpolation neighbors make the complete field periodic. */
function periodicNoise({ width, height }, random) {
  const points = Float32Array.from({ length: width * height }, random)
  return (u, v) => {
    const x = (u - Math.floor(u)) * width
    const y = (v - Math.floor(v)) * height
    const ix = Math.floor(x), iy = Math.floor(y)
    const nx = (ix + 1) % width, ny = (iy + 1) % height
    const tx = smooth(x - ix), ty = smooth(y - iy)
    return mix(
      mix(points[iy * width + ix], points[iy * width + nx], tx),
      mix(points[ny * width + ix], points[ny * width + nx], tx), ty)
  }
}

function waterSampler() {
  const random = seededRandom()
  const broad = periodicNoise(LATTICES.broad, random), deep = periodicNoise(LATTICES.depth, random)
  const warp = periodicNoise(LATTICES.warp, random), waveNoise = periodicNoise(LATTICES.wave, random)
  const fine = periodicNoise(LATTICES.fine, random), grains = periodicNoise(LATTICES.grain, random)
  return (u, v) => {
    const flow = warp(u, v) - HALF
    const cross = warp(u + FLOW.crossU, v + FLOW.crossV) - HALF
    const diffuse = broad(u + cross * FLOW.depthWarp, v + flow * FLOW.depthWarp)
    const variation = deep(u + cross * FLOW.depthWarp, v + flow * FLOW.depthWarp)
    const wave = waveNoise(u, v + flow * FLOW.waveWarp), micro = fine(u, v + flow * FLOW.fineWarp)
    const grain = grains(u, v)
    // A calm emerald depth field lends broad, irregular variation to the
    // authored surface. Fine highlights stay secondary to that variation.
    const rise = ramp(wave, LIGHT.crest.start, LIGHT.crest.range)
    const sheen = rise * (LIGHT.sheen.ambient + LIGHT.sheen.variation * diffuse)
    const peak = ramp(micro, LIGHT.peak.start, LIGHT.peak.range) * (LIGHT.peak.ambient + LIGHT.peak.variation * rise)
    const sparkle = ramp(micro, LIGHT.sparkle.start, LIGHT.sparkle.range) *
      ramp(grain, LIGHT.sparkle.grainStart, LIGHT.sparkle.grainRange) *
      (LIGHT.sparkle.ambient + LIGHT.sparkle.variation * diffuse)
    const shade = ramp(LIGHT.shadeStart - wave, 0, LIGHT.shadeStart)
    const depth = ramp(mix(diffuse, variation, FLOW.depthMix), DEPTH.start, DEPTH.range)
    const verdigris = ramp(diffuse, DEPTH.greenStart, DEPTH.greenRange) * ramp(variation, DEPTH.variationStart, DEPTH.variationRange)
    return { depth, verdigris, sheen, peak, sparkle, shade, grain }
  }
}

function channelValue(channel, light) {
  return channel.base + channel.depth * light.depth + channel.verdigris * light.verdigris + channel.sheen * light.sheen +
    channel.peak * light.peak + channel.sparkle * light.sparkle - channel.shade * light.shade + channel.grain * light.grain
}

const wrap = (value, period) => (value % period + period) % period

function authoredWaterPixels() {
  const atlas = fileURLToPath(new URL('../src/assets/environments/terrain/water.webp', import.meta.url))
  const { sourceSize } = QUILT
  const bytes = sourceSize * sourceSize * CHANNELS.length
  const data = execFileSync('magick', [atlas, '-crop', `${sourceSize}x${sourceSize}+0+0`, '+repage', '-depth', '8', 'rgb:-'], {
    maxBuffer: bytes + sourceSize,
  })
  if (data.length !== bytes) throw new Error('Unexpected authored Meadow water dimensions')
  return data
}

function sampleAnchor(source, anchor, dx, dy, channel) {
  const { sourceSize } = QUILT
  const u = wrap(anchor.u + (dx * anchor.cos * anchor.flip - dy * anchor.sin) * anchor.scale, sourceSize)
  const v = wrap(anchor.v + (dx * anchor.sin * anchor.flip + dy * anchor.cos) * anchor.scale, sourceSize)
  const x = Math.floor(u), y = Math.floor(v)
  const nextX = (x + 1) % sourceSize, nextY = (y + 1) % sourceSize
  const pixel = (px, py) => source[(py * sourceSize + px) * CHANNELS.length + channel]
  return mix(mix(pixel(x, y), pixel(nextX, y), u - x), mix(pixel(x, nextY), pixel(nextX, nextY), u - x), v - y)
}

/** Recombine the existing painted water using a wrapped, softly overlapping
 * quilt. A new seed changes the source offset, angle, scale and reflection of
 * each patch without creating a repeating curl every 256 world units. */
function quiltSampler(source) {
  const { grid, sourceSize } = QUILT
  const spacing = SIZE / grid
  const random = seededRandom(QUILT.seed)
  const anchors = Array.from({ length: grid * grid }, () => {
    const angle = (random() - HALF) * QUILT.angleRange
    return {
      u: random() * sourceSize, v: random() * sourceSize,
      cos: Math.cos(angle), sin: Math.sin(angle),
      scale: QUILT.scaleMin + random() * QUILT.scaleRange,
      flip: random() > HALF ? 1 : -1,
    }
  })
  return (x, y) => {
    const u = x / spacing, v = y / spacing
    const ix = Math.floor(u), iy = Math.floor(v)
    const dx = (u - ix) * spacing, dy = (v - iy) * spacing
    const tx = ramp(u - ix, QUILT.blendStart, QUILT.blendRange), ty = ramp(v - iy, QUILT.blendStart, QUILT.blendRange)
    const nx = (ix + 1) % grid, ny = (iy + 1) % grid
    const a = anchors[iy * grid + ix], b = anchors[iy * grid + nx]
    const c = anchors[ny * grid + ix], d = anchors[ny * grid + nx]
    return channel => mix(
      mix(sampleAnchor(source, a, dx, dy, channel), sampleAnchor(source, b, dx - spacing, dy, channel), tx),
      mix(sampleAnchor(source, c, dx, dy - spacing, channel), sampleAnchor(source, d, dx - spacing, dy - spacing, channel), tx), ty)
  }
}

function renderWater() {
  const data = new Uint8ClampedArray(SIZE * SIZE * CHANNELS.length)
  const sample = waterSampler()
  const quilt = quiltSampler(authoredWaterPixels())
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const light = sample((x + HALF) / SIZE, (y + HALF) / SIZE)
      const painted = quilt(x, y)
      const offset = (y * SIZE + x) * CHANNELS.length
      for (const [index, channel] of CHANNELS.entries()) {
        data[offset + index] = mix(channelValue(channel, light), painted(index), QUILT.authoredMix)
      }
    }
  }
  return Buffer.from(data.buffer)
}

const output = fileURLToPath(new URL('../src/assets/environments/meadow/water.webp', import.meta.url))
const ppm = Buffer.concat([Buffer.from(`P6\n${SIZE} ${SIZE}\n255\n`), renderWater()])
execFileSync('magick', ['ppm:-', '-quality', WEBP_QUALITY, output], { input: ppm })
console.log(`Baked ${SIZE}² Meadow water material: ${output}`)
