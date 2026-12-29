import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'

const GAP = 2
const MAX_SIDE = 2048
const MIN_COLUMNS = 4
const MARQUEE = { width: 148, height: 136, left: 6, top: 18 }
const SIGN = { height: 8, top: 22 }

interface MotionFrame {
  readonly feature: ZoneItem['feature']
  readonly key: string
  readonly x: number
  readonly y: number
  readonly size: number
}

export function motionCrop({ feature, size }: Pick<MotionFrame, 'feature' | 'size'>) {
  // The marquee spans ±49 by -41.5 .. 49 in a 108-unit square, including
  // glow. On roadside signs only the single horizontal row of bulbs moves.
  if (feature === 'casino') return MARQUEE
  if (feature === 'roadhouse') return { ...SIGN, width: size, left: 0 }
  return { width: size, height: size, left: 0, top: 0 }
}

type Frame = MotionFrame & ReturnType<typeof motionCrop>

function layout(frames: readonly Frame[], width: number) {
  const cells = []
  let x = 0, y = 0, bottom = 0
  for (const frame of frames) {
    if (x + frame.width + GAP > width) {
      x = 0
      y = bottom
    }
    cells.push({ ...frame, x, y, sourceX: frame.x + frame.left, sourceY: frame.y + frame.top })
    x += frame.width + GAP
    bottom = Math.max(bottom, y + frame.height + GAP)
  }
  return { width, height: bottom, cells }
}

// Keep the original drawing coordinates. Moving vector strokes on the source
// sheet can change antialiasing and gradient dithering even at integer offsets.
export function packMotionSheet(source: HTMLCanvasElement, frames: readonly MotionFrame[]) {
  const original = frames.map(frame => ({ ...frame, width: frame.size, height: frame.size, left: 0, top: 0 }))
  if (!frames.some(frame => frame.feature === 'casino' || frame.feature === 'roadhouse')) return { canvas: source, frames: original }
  const boxes = frames.map(frame => ({ ...frame, ...motionCrop(frame) })).sort((a, b) => b.height - a.height)
  const stride = Math.max(...boxes.map(frame => frame.width)) + GAP
  let best: ReturnType<typeof layout> | undefined
  let area = source.width * source.height
  for (let width = MIN_COLUMNS * stride; width <= MAX_SIDE; width += stride) {
    const plan = layout(boxes, width)
    if (plan.height > MAX_SIDE || width * plan.height >= area) continue
    area = width * plan.height
    best = plan
  }
  if (!best) return { canvas: source, frames: original }
  const { canvas, context } = createArtCanvas(best.width, best.height)
  for (const { sourceX, sourceY, width, height, x, y } of best.cells) {
    context.drawImage(source, sourceX, sourceY, width, height, x, y, width, height)
  }
  source.width = 0
  return { canvas, frames: best.cells }
}
