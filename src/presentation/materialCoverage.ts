import type { Vector2 } from '@/domain/model'
import type { MaskPlan } from './wetRoadMask'

/** Compact CPU view of the same clipped alpha mask that is uploaded to Phaser.
 * No per-frame readback or independent snow distribution. */
export function createMaterialCoverage(plan: MaskPlan, rgba: Uint8ClampedArray): (point: Vector2) => number {
  const { width, height, origin, extent } = plan
  if (rgba.length !== width * height * 4) throw new Error('Invalid surface material mask')
  const alpha = new Uint8Array(width * height)
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3] ?? 0
  return ({ x, y }) => {
    const px = Math.floor((x - origin.x) / extent.x * width)
    const py = Math.floor((y - origin.y) / extent.y * height)
    if (px < 0 || py < 0 || px >= width || py >= height) return 0
    return (alpha[py * width + px] ?? 0) / 255
  }
}
