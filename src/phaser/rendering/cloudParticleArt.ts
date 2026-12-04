/** Shared grayscale cloud sprite. Phaser tints it per surface; the light/dark
 * folds and transparent gaps create a sense of volume without a lit shader.
 * Generated once, not per emission or frame. */
export const CLOUD_TEXTURE_SIZE = 64

const LOBES = [
  [-.30, -.19, .51, .94], [.24, -.25, .49, .9],
  [.32, .21, .48, .88], [-.24, .30, .46, .79],
  [-.03, .02, .62, .94], [.03, -.43, .32, .65],
] as const

function smooth(value: number): number {
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

export function cloudTexturePixels(): Uint8ClampedArray {
  const size = CLOUD_TEXTURE_SIZE
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + .5) / size * 2 - 1
      const py = (y + .5) / size * 2 - 1
      let density = 0
      let light = 0
      for (const [cx, cy, radius, opacity] of LOBES) {
        const dx = (px - cx) / radius, dy = (py - cy) / radius
        const coverage = smooth((1 - Math.hypot(dx, dy)) * 1.6) * opacity
        const lit = 185 + 65 * smooth(.55 - dx * .34 - dy * .42)
        density += coverage
        light += coverage * lit
      }
      const noise = Math.sin(px * 18 + py * 9) * Math.cos(py * 15 - px * 8)
      const alpha = (1 - Math.exp(-density * 1.7)) * (1 - .10 * Math.abs(noise))
      const shade = density > 0 ? light / density + noise * 12 : 0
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
