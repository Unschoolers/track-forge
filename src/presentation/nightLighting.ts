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

const BEAM_VERTICAL_ORIGIN = 0.5
const HEADLIGHT_FALLOFF = [
  { offset: 0, color: 'rgba(255, 239, 207, 0.44)' },
  { offset: 0.12, color: 'rgba(255, 246, 220, 0.56)' },
  { offset: 0.35, color: 'rgba(249, 245, 230, 0.51)' },
  { offset: 0.58, color: 'rgba(232, 240, 250, 0.30)' },
  { offset: 0.8, color: 'rgba(213, 230, 250, 0.10)' },
  { offset: 1, color: 'rgba(213, 230, 250, 0)' },
] as const

let cachedBeam: HTMLCanvasElement | undefined

/** Build once and reuse; no gradients or meshes allocated on race frames. */
export function getNightHeadlightBeam(): HTMLCanvasElement {
  if (cachedBeam) return cachedBeam

  const canvas = document.createElement('canvas')
  canvas.width = NIGHT_HEADLIGHT.width
  canvas.height = NIGHT_HEADLIGHT.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create night headlight texture')

  ctx.save()
  ctx.translate(0, canvas.height * BEAM_VERTICAL_ORIGIN)
  // A single continuous cone with feathered edges, not overlapping triangles.
  // The same raster is drawn by the flyover and uploaded once in Phaser.
  ctx.filter = 'blur(5px)'
  const gradient = ctx.createLinearGradient(
    NIGHT_HEADLIGHT.sourceX, 0, NIGHT_HEADLIGHT.farX, 0,
  )
  for (const { offset, color } of HEADLIGHT_FALLOFF) gradient.addColorStop(offset, color)
  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.moveTo(NIGHT_HEADLIGHT.sourceX, -NIGHT_HEADLIGHT.nearHalfWidth)
  ctx.lineTo(NIGHT_HEADLIGHT.farX, -NIGHT_HEADLIGHT.farHalfWidth)
  ctx.lineTo(NIGHT_HEADLIGHT.farX, NIGHT_HEADLIGHT.farHalfWidth)
  ctx.lineTo(NIGHT_HEADLIGHT.sourceX, NIGHT_HEADLIGHT.nearHalfWidth)
  ctx.closePath()
  ctx.fill()
  ctx.restore()

  cachedBeam = canvas
  return canvas
}
