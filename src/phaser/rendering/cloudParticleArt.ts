/** Shared grayscale cloud sprite. Phaser tints it per surface; the light/dark
 * folds and transparent gaps create a sense of volume without a lit shader.
 * Generated once, not per emission or frame. */
export const CLOUD_TEXTURE_SIZE = 64

const CLOUD_PROFILE = {
  radius: .86, edgeRadius: .94, edgeFeather: .18,
  warpX: .095, warpY: .075, turbulence: .085, wisps: .04,
  cloudShade: 222, foldShade: 18, wispShade: 11,
} as const

const CLOUD_FREQUENCIES = {
  warp: { primary: 6, crossX: 4, crossY: 3 },
  fold: { x: 7, y: 4, crossX: 3, crossY: 6 },
  wisp: { x: 18, y: 9, crossX: 8, crossY: 15 },
} as const

function smooth(value: number): number {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

export function cloudTexturePixels(): Uint8ClampedArray {
  const size = CLOUD_TEXTURE_SIZE
  const { warp, fold, wisp } = CLOUD_FREQUENCIES
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + .5) / size * 2 - 1
      const py = (y + .5) / size * 2 - 1
      const flowX = px + CLOUD_PROFILE.warpX * Math.sin(py * warp.primary + Math.sin(px * warp.crossX))
      const flowY = py + CLOUD_PROFILE.warpY * Math.cos(px * warp.primary - py * warp.crossY)
      const folds = Math.sin(flowX * fold.x + flowY * fold.y) * Math.cos(flowY * fold.crossY - flowX * fold.crossX)
      const wisps = Math.sin(flowX * wisp.x + flowY * wisp.y) * Math.cos(flowY * wisp.crossY - flowX * wisp.crossX)
      const radius = Math.hypot(flowX, flowY) / CLOUD_PROFILE.radius
      // A continuous, feathered density field instead of overlapping solid
      // lobes. Wispy curled folds break up the silhouette and melt into smoke.
      const density = smooth(1 - radius * (1 + folds * CLOUD_PROFILE.turbulence))
      const edge = smooth((CLOUD_PROFILE.edgeRadius - Math.hypot(px, py)) / CLOUD_PROFILE.edgeFeather)
      const alpha = density * edge * (1 - Math.abs(folds) * CLOUD_PROFILE.turbulence - Math.abs(wisps) * CLOUD_PROFILE.wisps)
      const shade = CLOUD_PROFILE.cloudShade + folds * CLOUD_PROFILE.foldShade + wisps * CLOUD_PROFILE.wispShade
      const i = (y * size + x) * 4
      data[i] = shade
      data[i + 1] = shade
      data[i + 2] = shade
      data[i + 3] = 255 * alpha
    }
  }
  return data
}

/** The cloud expands rapidly near its source and more slowly as it disperses.
 * Normalized lifetime is shared by scale, rotation and fading. */
export function cloudExpansion(age: number): number {
  return 1 - (1 - age) ** 2
}

export function cloudOpacity(age: number): number {
  return (1 - age) ** 1.4 * (.55 + .45 * smooth(age * 7))
}

export function cloudMotion(id: number): { angle: number; spin: number; driftX: number; driftY: number } {
  // Stable variation, independent of gameplay random source and render FPS.
  const phase = ((id * 137.508) % 360 + 360) % 360
  const radians = phase * Math.PI / 180
  return { angle: phase, spin: id % 2 === 0 ? 45 : -45,
    driftX: 4 + Math.cos(radians) * 4, driftY: Math.sin(radians) * 4 }
}
