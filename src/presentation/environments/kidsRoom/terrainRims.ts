import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { appendBankSegment, type TerrainBitmapItem } from '../terrainBitmapPrimitives'

// Strokes run from the innermost band to the contact edge. The terrace
// clip leaves only the interior half, so the rims never widen the hill.
const PAPER_RIM = [
  { width: 28, day: '#ebe0c9', night: '#8d899a' },
  { width: 24, day: '#ac8964', night: '#676077' },
  { width: 21.5, day: '#e4d5b8', night: '#878193' },
  { width: 16, day: '#ad8a67', night: '#645d72' },
  { width: 13.5, day: '#decbac', night: '#80798c' },
  { width: 8, day: '#a47e5d', night: '#5a5066' },
  { width: 5.5, day: '#d1bb97', night: '#73697e' },
  { width: 2.5, day: '#886548', night: '#493e53' },
]

const WALNUT_RIM = [
  { width: 17, day: 'rgba(103,57,31,0.28)', night: 'rgba(56,38,49,0.32)' },
  { width: 13, day: 'rgba(218,158,97,0.35)', night: 'rgba(158,116,102,0.34)' },
  { width: 9, day: '#9f6944', night: '#6b5055' },
  { width: 6, day: '#76482f', night: '#533945' },
  { width: 2.5, day: '#5a392b', night: '#3e2b3c' },
]

export function usesKidsRoomHillRims({ environment, snow }: { environment: TrackEnvironmentId; snow?: boolean | undefined }): boolean {
  return environment === 'kids-room' && !snow
}

/** Paint on the active terrace clip using the same world path on both sides of a tile seam. */
export function paintKidsRoomHillRim(context: CanvasRenderingContext2D, items: readonly TerrainBitmapItem[], level: number, night: boolean): void {
  const kind = level === 1 ? 'hill-bank' : 'hill-upper-bank'
  let hasBank = false
  context.beginPath()
  for (const item of items) {
    if (item.kind !== kind) continue
    appendBankSegment(context, item.segment)
    hasBank = true
  }
  if (!hasBank) return
  context.lineCap = 'round'
  for (const { width, day, night: nightColor } of level === 1 ? PAPER_RIM : WALNUT_RIM) {
    context.lineWidth = width
    context.strokeStyle = night ? nightColor : day
    context.stroke()
  }
}
