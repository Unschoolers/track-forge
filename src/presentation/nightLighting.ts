import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

interface NightLightingProfile {
  readonly groundTint: string
  readonly roadTint: string
  readonly structureTint: string
  readonly lampPool: number
  readonly lampFixture: number
}

/** Ambient color lives in the baked materials. Lamps add the local contrast. */
export const NIGHT_LIGHTING = {
  grass: {
    groundTint: 'rgba(3, 22, 55, 0.75)', roadTint: 'rgba(13, 32, 49, 0.46)',
    structureTint: 'rgba(12, 36, 46, 0.45)', lampPool: 0xffb869, lampFixture: 0xffedbd,
  },
  desert: {
    groundTint: 'rgba(27, 21, 42, 0.79)', roadTint: 'rgba(34, 27, 52, 0.49)',
    structureTint: 'rgba(55, 32, 59, 0.50)', lampPool: 0xffb85d, lampFixture: 0xffde9a,
  },
  cityscape: {
    groundTint: 'rgba(4, 16, 47, 0.76)', roadTint: 'rgba(14, 34, 59, 0.49)',
    structureTint: 'rgba(13, 31, 52, 0.53)', lampPool: 0xffd091, lampFixture: 0xffedc9,
  },
  'kids-room': {
    groundTint: 'rgba(10, 11, 55, 0.72)', roadTint: 'rgba(24, 30, 65, 0.47)',
    structureTint: 'rgba(22, 26, 63, 0.44)', lampPool: 0xffb874, lampFixture: 0xffdfb3,
  },
} as const satisfies Record<TrackEnvironmentId, NightLightingProfile>

/**
 * Shared pre-race and gameplay headlight asset. Environment/road textures are
 * already night-tinted, so no second fullscreen darkening overlay is needed.
 */
export const NIGHT_HEADLIGHT = {
  width: 164,
  height: 92,
  sourceX: 6,
  carFrontX: 17,
  farX: 156,
  nearHalfWidth: 7,
  farHalfWidth: 38,
} as const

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
  ctx.translate(0, canvas.height / 2)
  // A single continuous cone with feathered edges, not overlapping triangles.
  // The same raster is drawn by the flyover and uploaded once in Phaser.
  ctx.filter = 'blur(3.5px)'
  const gradient = ctx.createLinearGradient(
    NIGHT_HEADLIGHT.sourceX, 0, NIGHT_HEADLIGHT.farX, 0,
  )
  gradient.addColorStop(0, 'rgba(255, 238, 193, 0.42)')
  gradient.addColorStop(0.12, 'rgba(255, 244, 212, 0.53)')
  gradient.addColorStop(0.35, 'rgba(248, 242, 224, 0.36)')
  gradient.addColorStop(0.58, 'rgba(229, 239, 250, 0.16)')
  gradient.addColorStop(0.8, 'rgba(213, 230, 250, 0.04)')
  gradient.addColorStop(1, 'rgba(213, 230, 250, 0)')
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
