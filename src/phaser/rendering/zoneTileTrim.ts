import type { WorldBounds } from '@/presentation/environments/groundTexture'

const STRIDE = 4
const ALPHA = 3

/** Inclusive of every nonzero alpha, even the faintest light and shadow. */
export function paintedBounds({ data, width, height }: ImageData): WorldBounds | undefined {
  let left = width, right = 0, top = height, bottom = 0
  for (let y = 0; y < height; y++) {
    const start = y * width * STRIDE + ALPHA
    let x = 0
    while (x < width && !data[start + x * STRIDE]) x++
    if (x === width) continue
    top = Math.min(top, y)
    bottom = y + 1
    left = Math.min(left, x)
    x = width - 1
    while (x >= right && !data[start + x * STRIDE]) x--
    right = Math.max(right, x + 1)
  }
  if (bottom === 0) return
  return { left, top, right, bottom }
}

export function trimZoneTile(context: CanvasRenderingContext2D, bounds: WorldBounds, divisor: number, gutter: number) {
  const { canvas } = context
  const { width, height } = canvas
  const pixels = context.getImageData(0, 0, width, height)
  const ink = paintedBounds(pixels)
  if (!ink) return
  // Allow a transparent edge inside the sprite for linear filtering, and
  // preserve the original sampling gutter even on a shared tile boundary.
  const pad = gutter + 1
  const left = Math.max(0, ink.left - pad)
  const right = Math.max(0, width - ink.right - pad)
  const top = Math.max(0, ink.top - pad)
  const bottom = Math.max(0, height - ink.bottom - pad)
  if (left + right + top + bottom === 0) return { canvas, bounds }
  if (left + right) canvas.width = width - left - right
  if (top + bottom) canvas.height = height - top - bottom
  context.putImageData(pixels, -left, -top)
  return {
    canvas,
    bounds: {
      left: bounds.left + left * divisor, top: bounds.top + top * divisor,
      right: bounds.right - right * divisor, bottom: bounds.bottom - bottom * divisor,
    },
  }
}
