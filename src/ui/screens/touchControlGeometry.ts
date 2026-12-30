import { clamp } from '@/domain/geometry/math'
import { MAX_TOUCH_SIZE, MIN_TOUCH_SIZE, type TouchPlacement } from '@/application/touchLayouts'

type Area = { width: number; height: number }
export type Box = Area & { x: number; y: number }
const GAP = 4
const MIN_TARGET = 48
const PERCENT = 100

/** Store fractions of the available travel so a thumb target stays against its chosen edge. */
export function placementBox(area: Area, base: Box, placement: TouchPlacement): Box {
  const scale = placement.size / PERCENT
  const width = Math.min(area.width, Math.max(MIN_TARGET, base.width * scale))
  const height = Math.min(area.height, Math.max(MIN_TARGET, base.height * scale))
  return { x: (area.width - width) * placement.x, y: (area.height - height) * placement.y, width, height }
}

export function boxPlacement(area: Area, box: Box, size = PERCENT): TouchPlacement {
  const fraction = (offset: number, travel: number) => travel > 0 ? clamp(offset / travel, 0, 1) : 0
  return { x: fraction(box.x, area.width - box.width), y: fraction(box.y, area.height - box.height), size }
}

function separated(a: Box, b: Box): boolean {
  return a.x + a.width + GAP <= b.x || b.x + b.width + GAP <= a.x ||
    a.y + a.height + GAP <= b.y || b.y + b.height + GAP <= a.y
}

/** The closest legal location lies on the requested axes or beside another hit target. */
export function nearestFreeBox(area: Area, target: Box, occupied: readonly Box[]): Box | undefined {
  const maxX = area.width - target.width
  const maxY = area.height - target.height
  if (maxX < 0 || maxY < 0) return undefined
  const xs = [clamp(target.x, 0, maxX)]
  const ys = [clamp(target.y, 0, maxY)]
  for (const box of occupied) {
    xs.push(box.x - target.width - GAP, box.x + box.width + GAP)
    ys.push(box.y - target.height - GAP, box.y + box.height + GAP)
  }
  let best: Box | undefined
  let distance = Infinity
  const validY = ys.filter(y => y >= 0 && y <= maxY)
  for (const x of xs.filter(x => x >= 0 && x <= maxX)) {
    for (const y of validY) {
      const delta = Math.hypot(x - target.x, y - target.y)
      if (delta >= distance) continue
      const candidate = { ...target, x, y }
      if (!occupied.every(other => separated(candidate, other))) continue
      best = candidate
      distance = delta
    }
  }
  return best
}

export function movePlacement(area: Area, base: Box, start: TouchPlacement,
  change: { dx: number; dy: number; size: number }, occupied: readonly Box[]): TouchPlacement | undefined {
  const size = clamp(Math.round(change.size), MIN_TOUCH_SIZE, MAX_TOUCH_SIZE)
  const before = placementBox(area, base, start)
  const next = placementBox(area, base, { ...start, size })
  const center = 0.5
  next.x = before.x + change.dx + (before.width - next.width) * center
  next.y = before.y + change.dy + (before.height - next.height) * center
  const fitted = nearestFreeBox(area, next, occupied)
  return fitted && boxPlacement(area, fitted, size)
}
