import { connectedZoneAt } from '@/domain/editor/zoneSelection'
import type { Vector2 } from '@/domain/geometry/vector2'
import { ZONE_CELL_SIZE, type SceneryZones } from '@/domain/track/sceneryZones'
import { zoneCellIndex, type ZoneCellWindow } from '@/domain/track/zoneCellIndex'
import type Phaser from 'phaser'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { TextureBrushCursor } from '@/phaser/input/editorTextureInput'

const BRUSH_OUTLINE = 0x202120
const REJECTED_BRUSH_COLOR = 0xff635e
const SELECTED_MASK_COLOR = 0xffcf75
const BRUSH_COLORS = { 0: 0xffdf83, 1: 0xffc29b, 2: 0xe1eef2, 3: 0xffffff }
const ZONE_BRUSH_COLORS = {
  forest: 0x74b66c,
  'dark-forest': 0x5e8b85,
  rocky: 0xd3c3ac,
  wetlands: 0x6bbfc5,
  pasture: 0xe3cf7a,
  orchard: 0xf39a97,
  'small-town': 0xeb9472,
  spectators: 0xeeb267,
  'city-old-town': 0xd6a283,
  'city-downtown': 0x84badd,
  'city-industrial': 0xe3bc67,
  'city-park': 0x88c87e,
  'desert-canyon': 0xff8a56,
  'desert-oasis': 0x42deb6,
  'desert-route': 0xf2c05b,
  'desert-ghost': 0xd8a881,
  'desert-strip': 0xff77cc,
  'desert-area': 0x99eb6d,
  'kids-laundry': 0xfcb589,
  'kids-cozy': 0xf4c48c,
  'kids-bricks': 0xffd252,
  'kids-crafts': 0xfc97ac,
  'kids-toys': 0x8de8b9,
  'kids-bedtime': 0xc2b7ff,
  erase: 0xffffff,
}
const OUTLINE_WIDTH = 3
const OUTLINE_ALPHA = 0.8

export function renderTextureBrushCursor(
  graphics: Phaser.GameObjects.Graphics,
  cursor: TextureBrushCursor | undefined,
  zoom: number,
): void {
  if (!cursor) return
  const { position: { x, y }, brush } = cursor
  const { radius } = brush
  const color = cursor.rejected ? REJECTED_BRUSH_COLOR : 'kind' in brush ? ZONE_BRUSH_COLORS[brush.kind] : BRUSH_COLORS[brush.material]
  if (cursor.selecting) {
    graphics.lineStyle(OUTLINE_WIDTH / zoom, color, 1)
    graphics.strokeRect(Math.floor(x / ZONE_CELL_SIZE) * ZONE_CELL_SIZE, Math.floor(y / ZONE_CELL_SIZE) * ZONE_CELL_SIZE, ZONE_CELL_SIZE, ZONE_CELL_SIZE)
    return
  }
  graphics.lineStyle(OUTLINE_WIDTH / zoom, BRUSH_OUTLINE, OUTLINE_ALPHA)
  graphics.strokeCircle(x, y, radius)
  graphics.lineStyle(1 / zoom, color, 1)
  graphics.strokeCircle(x, y, radius)
}

const MASK_ALPHA = 0.12
const SELECTED_ALPHA = 0.45
const selections = new WeakMap<SceneryZones, { anchor: Vector2; cells: SceneryZones }>()

export function zoneMaskSelection(zones: SceneryZones, anchor: Vector2 | null | undefined): SceneryZones | undefined {
  if (!anchor) return
  const cached = selections.get(zones)
  if (cached?.anchor.x === anchor.x && cached.anchor.y === anchor.y) return cached.cells
  const cells = connectedZoneAt(zones, anchor)
  selections.set(zones, { anchor, cells })
  return cells
}

/** Suitability can change with later terrain or road edits. Reveal dormant cells during
 * a stroke and when erasing so every saved part of the mask remains discoverable. */
export function renderZoneMask(
  graphics: Phaser.GameObjects.Graphics, cells: SceneryZones | ZoneCellWindow | undefined, bounds: WorldBounds, selection?: SceneryZones,
): void {
  if (!cells) return
  const window = 'inBounds' in cells ? cells : zoneCellIndex(cells)
  for (const { x, y, kind } of window.inBounds(bounds)) {
    graphics.fillStyle(ZONE_BRUSH_COLORS[kind], MASK_ALPHA)
    graphics.fillRect(x * ZONE_CELL_SIZE, y * ZONE_CELL_SIZE, ZONE_CELL_SIZE, ZONE_CELL_SIZE)
  }
  if (!selection?.length) return
  graphics.fillStyle(SELECTED_MASK_COLOR, SELECTED_ALPHA)
  for (const { x, y } of zoneCellIndex(selection).inBounds(bounds)) {
    graphics.fillRect(x * ZONE_CELL_SIZE, y * ZONE_CELL_SIZE, ZONE_CELL_SIZE, ZONE_CELL_SIZE)
  }
}
