import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

interface NightLightingProfile {
  readonly groundTint: string
  readonly roadTint: string
  readonly structureTint: string
  readonly lampPool: number
  readonly lampFixture: number
  readonly lampSpread: { readonly acrossRoad: number; readonly alongRoad: number }
  readonly lampExposure: number
}

/** Ambient color lives in the baked materials. Lamps add the local contrast. */
export const NIGHT_LIGHTING = {
  grass: {
    groundTint: 'rgba(4, 19, 39, 0.80)', roadTint: 'rgba(8, 20, 42, 0.61)',
    structureTint: 'rgba(9, 30, 41, 0.49)', lampPool: 0xffad56, lampFixture: 0xffe5b2,
    lampSpread: { acrossRoad: 1.70, alongRoad: 0.90 }, lampExposure: 0.95,
  },
  desert: {
    groundTint: 'rgba(29, 17, 38, 0.86)', roadTint: 'rgba(27, 18, 39, 0.61)',
    structureTint: 'rgba(48, 26, 47, 0.57)', lampPool: 0xff9f45, lampFixture: 0xffd491,
    lampSpread: { acrossRoad: 1.92, alongRoad: 0.74 }, lampExposure: 0.97,
  },
  cityscape: {
    groundTint: 'rgba(5, 15, 38, 0.82)', roadTint: 'rgba(6, 19, 44, 0.63)',
    structureTint: 'rgba(10, 26, 49, 0.56)', lampPool: 0xffa653, lampFixture: 0xffd49c,
    lampSpread: { acrossRoad: 1.62, alongRoad: 0.83 }, lampExposure: 0.83,
  },
  'kids-room': {
    groundTint: 'rgba(10, 10, 51, 0.79)', roadTint: 'rgba(21, 23, 60, 0.58)',
    structureTint: 'rgba(19, 24, 62, 0.47)', lampPool: 0xff9a68, lampFixture: 0xffd9b0,
    lampSpread: { acrossRoad: 1.56, alongRoad: 1.11 }, lampExposure: 0.93,
  },
} as const satisfies Record<TrackEnvironmentId, NightLightingProfile>

/**
 * Shared pre-race and gameplay headlight asset. Environment/road textures are
 * already night-tinted, so no second fullscreen darkening overlay is needed.
 */
export const NIGHT_HEADLIGHT = {
  width: 210,
  height: 104,
  sourceX: 6,
  carFrontX: 17,
  farX: 198,
  nearHalfWidth: 9,
  farHalfWidth: 40,
} as const

// Pair of overlapping projector lobes, widened and softened by distance.
const PROJECTOR = {
  centerNear: 5.5, centerSpread: 5,
  spotNear: 2.1, spotSpread: 12,
  featherStart: .4, spill: .22, hotSpot: .45,
  approach: .07, falloffStart: .13, neutralEnd: .65,
} as const
const RGBA = { stride: 4, red: 0, green: 1, blue: 2, alpha: 3, max: 255 } as const
const WARM = { red: 255, green: 240, blue: 211 } as const
const COOL = { red: 216, green: 233, blue: 249 } as const
const MIDPOINT = .5
const SMOOTHSTEP = { cubic: 3, doubled: 2 } as const

let cachedBeam: HTMLCanvasElement | undefined

function smoothstep(start: number, end: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)))
  return t * t * (SMOOTHSTEP.cubic - SMOOTHSTEP.doubled * t)
}

function interpolate(start: number, end: number, t: number): number {
  return start + (end - start) * t
}

function projectorEnergy(side: number, distance: number, width: number): number {
  const center = PROJECTOR.centerNear + PROJECTOR.centerSpread * distance
  const spread = PROJECTOR.spotNear + PROJECTOR.spotSpread * distance
  const left = (side - center) / spread
  const right = (side + center) / spread
  const a = Math.exp(-left * left), b = Math.exp(-right * right)
  const pair = a + b - a * b
  const edge = 1 - smoothstep(PROJECTOR.featherStart, 1, Math.abs(side) / width)
  return edge * (PROJECTOR.spill + PROJECTOR.hotSpot * pair)
}

function paintColumn(data: Uint8ClampedArray, x: number): void {
  const { sourceX, farX, width, height, nearHalfWidth, farHalfWidth } = NIGHT_HEADLIGHT
  const distance = (x - sourceX) / (farX - sourceX)
  const reach = smoothstep(0, PROJECTOR.approach, distance) * (1 - smoothstep(PROJECTOR.falloffStart, 1, distance))
  if (reach <= 0) return
  const neutral = smoothstep(PROJECTOR.approach, PROJECTOR.neutralEnd, distance)
  const red = interpolate(WARM.red, COOL.red, neutral)
  const green = interpolate(WARM.green, COOL.green, neutral)
  const blue = interpolate(WARM.blue, COOL.blue, neutral)
  const beamWidth = interpolate(nearHalfWidth, farHalfWidth, distance)
  for (let y = 0; y < height; y++) {
    const side = y + MIDPOINT - height * MIDPOINT
    const index = (y * width + x) * RGBA.stride
    data[index + RGBA.red] = red
    data[index + RGBA.green] = green
    data[index + RGBA.blue] = blue
    data[index + RGBA.alpha] = RGBA.max * reach * projectorEnergy(side, distance, beamWidth)
  }
}

/** Bake paired headlights into the existing one texture: no extra sprites,
 * gradients, allocations or texture uploads while driving. */
export function getNightHeadlightBeam(): HTMLCanvasElement {
  if (cachedBeam) return cachedBeam

  const canvas = document.createElement('canvas')
  canvas.width = NIGHT_HEADLIGHT.width
  canvas.height = NIGHT_HEADLIGHT.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create night headlight texture')

  const image = ctx.createImageData(canvas.width, canvas.height)
  for (let x = 0; x < canvas.width; x++) paintColumn(image.data, x)
  ctx.putImageData(image, 0, 0)
  cachedBeam = canvas
  return canvas
}
