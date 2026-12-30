import type { WorldBounds } from '@/presentation/environments/groundTexture'

const STRIDE = 4
const ALPHA = 3

/** Inclusive of every nonzero alpha, even the faintest light and shadow. */
export function paintedBounds({ data, width, height }: ImageData, frameHeight = height): WorldBounds | undefined {
  let left = width, right = 0, top = height, bottom = 0
  for (let y = 0; y < height; y++) {
    const start = y * width * STRIDE + ALPHA
    let x = 0
    while (x < width && !data[start + x * STRIDE]) x++
    if (x === width) continue
    // Identical crops keep the stacked ground and upper frames registered.
    const row = y % frameHeight
    top = Math.min(top, row)
    bottom = Math.max(bottom, row + 1)
    left = Math.min(left, x)
    x = width - 1
    while (x >= right && !data[start + x * STRIDE]) x--
    right = Math.max(right, x + 1)
  }
  if (bottom === 0) return
  return { left, top, right, bottom }
}

export function trimZoneTile(context: CanvasRenderingContext2D, bounds: WorldBounds, divisor: number, gutter: number, frames = 1) {
  const { canvas } = context
  const { width, height } = canvas
  const pixels = context.getImageData(0, 0, width, height)
  const frameHeight = height / frames
  const ink = paintedBounds(pixels, frameHeight)
  if (!ink) return
  // Allow a transparent edge inside the sprite for linear filtering, and
  // preserve the original sampling gutter even on a shared tile boundary.
  const pad = gutter + 1
  const left = Math.max(0, ink.left - pad)
  const right = Math.max(0, width - ink.right - pad)
  const top = Math.max(0, ink.top - pad)
  const bottom = Math.max(0, frameHeight - ink.bottom - pad)
  if (left + right + top + bottom === 0) return { canvas, bounds }
  if (left + right) canvas.width = width - left - right
  const cropped = frameHeight - top - bottom
  if (top + bottom) canvas.height = cropped * frames
  for (let i = 0; i < frames; i++) {
    const y = i * frameHeight + top
    context.putImageData(pixels, -left, i * cropped - y, left, y, canvas.width, cropped)
  }
  return {
    canvas,
    bounds: {
      left: bounds.left + left * divisor, top: bounds.top + top * divisor,
      right: bounds.right - right * divisor, bottom: bounds.bottom - bottom * divisor,
    },
  }
}
