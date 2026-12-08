import type { SurfaceId } from '@/domain/model'
import type { RoadPathPoint } from '@/domain/track/pathBuilder'

export interface RoadMaterialStroke {
  readonly start: { readonly x: number; readonly y: number }
  readonly end: { readonly x: number; readonly y: number }
  readonly color: number
  readonly alpha: number
  readonly width: number
}

const TOY_ROAD_SPACING: Record<SurfaceId, number> = { street: 74, dirt: 38, ice: 42 }

/**
 * Embossed details follow road distance, not the draw chunk or the viewport.
 * Called only while baking the ribbon or rendering the small flyover.
 * Never affects friction, collision, road width or saved track geometry.
 */
export function kidsRoomRoadStrokes(
  surface: SurfaceId,
  from: Pick<RoadPathPoint, 'x' | 'y' | 'distance'>,
  to: Pick<RoadPathPoint, 'x' | 'y' | 'distance'>,
  night: boolean,
): readonly RoadMaterialStroke[] {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  const distanceSpan = to.distance - from.distance
  if (length < 0.001 || distanceSpan <= 0 ||
    ![from.x, from.y, from.distance, to.x, to.y, to.distance].every(Number.isFinite)) return []

  const tangent = { x: dx / length, y: dy / length }
  const normal = { x: -tangent.y, y: tangent.x }
  const spacing = TOY_ROAD_SPACING[surface]
  const first = Math.floor(from.distance / spacing) + 1
  // Bound work for abnormally long preview segments; normal six-unit samples
  // cross at most one interval.
  const last = Math.min(Math.floor(to.distance / spacing), first + 31)
  const strokes: RoadMaterialStroke[] = []
  const paintMarker = TOY_MARKERS[surface]
  for (let marker = first; marker <= last; marker += 1) {
    const distance = marker * spacing
    const t = (distance - from.distance) / distanceSpan
    const center = { x: from.x + dx * t, y: from.y + dy * t }
    const at = (along: number, across: number) => ({
      x: center.x + tangent.x * along + normal.x * across,
      y: center.y + tangent.y * along + normal.y * across,
    })
    paintMarker(marker, night, ([along1, across1, along2, across2], color, alpha, width) => {
      strokes.push({ start: at(along1, across1), end: at(along2, across2), color, alpha, width })
    })
  }
  return strokes
}

type MarkerPainter = (
  offsets: readonly [number, number, number, number],
  color: number, alpha: number, width: number,
) => void

function paintMat(_marker: number, night: boolean, draw: MarkerPainter): void {
  // Subtle seams and short stitches suggest a rolled-out toy play mat.
  draw([0, -31, 0, 31], night ? 0x9bb1d2 : 0x233d60, 0.3, 1.7)
  const stitch = night ? 0xd6c9a8 : 0xf4ddb1
  for (const edge of [-29, 29]) draw([-6, edge, 5, edge], stitch, 0.72, 1.6)
}

function paintCardboard(marker: number, night: boolean, draw: MarkerPainter): void {
  // Staggered paper fibers and occasional cardboard panel joins.
  const shift = (marker % 5 - 2) * 5
  draw([-10, shift - 8, 10, shift - 12], night ? 0xd1ad87 : 0x67472c, 0.38, 1.8)
  draw([-6, shift + 8, 4, shift + 11], night ? 0xe8c9a4 : 0xffe4b7, 0.48, 1.4)
  if (marker % 3 === 0) draw([0, -32, 0, 32], night ? 0x493727 : 0x896446, 0.4, 2.1)
}

function paintPlastic(marker: number, night: boolean, draw: MarkerPainter): void {
  // Directional reflections distinguish plastic from mat without changing physics.
  const shift = marker % 2 === 0 ? -17 : 16
  draw([-17, shift, 19, shift + 2], night ? 0x9cd8e7 : 0xeaffff, 0.72, 2.2)
  draw([-9, shift + 5, 8, shift + 5], night ? 0x74bad5 : 0xffffff, 0.36, 1.3)
  if (marker % 3 !== 0) return
  const highlight = night ? 0xc9eafb : 0xffffff
  draw([0, -3, 0, 5], highlight, 0.7, 1.5)
  draw([-4, 1, 4, 1], highlight, 0.7, 1.5)
}

const TOY_MARKERS: Record<SurfaceId, (marker: number, night: boolean, draw: MarkerPainter) => void> = {
  street: paintMat,
  dirt: paintCardboard,
  ice: paintPlastic,
}
