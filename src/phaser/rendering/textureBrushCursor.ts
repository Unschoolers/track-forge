import { ZONE_CELL_SIZE, type SceneryZones } from '@/domain/track/sceneryZones'
import type Phaser from 'phaser'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { zoneCellIndex } from '@/presentation/environments/zoneCellIndex'
import type { TextureBrushCursor } from '@/phaser/input/editorTextureInput'

const BRUSH_OUTLINE = 0x202120
const BRUSH_COLORS = { 0: 0xffdf83, 1: 0xffc29b, 2: 0xe1eef2, 3: 0xffffff }
const ZONE_BRUSH_COLORS = {
  forest: 0x74b66c,
  'dark-forest': 0x5e8b85,
  rocky: 0xd3c3ac,
  wetlands: 0x6bbfc5,
  spectators: 0xeeb267,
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
  const color = 'kind' in brush ? ZONE_BRUSH_COLORS[brush.kind] : BRUSH_COLORS[brush.material]
  graphics.lineStyle(OUTLINE_WIDTH / zoom, BRUSH_OUTLINE, OUTLINE_ALPHA)
  graphics.strokeCircle(x, y, radius)
  graphics.lineStyle(1 / zoom, color, 1)
  graphics.strokeCircle(x, y, radius)
}

const MASK_ALPHA = 0.25

/** Suitability can change with later terrain or road edits. Reveal dormant cells during
 * a stroke and when erasing so every saved part of the mask remains discoverable. */
export function renderZoneMask(
  graphics: Phaser.GameObjects.Graphics, cells: SceneryZones | undefined, bounds: WorldBounds,
): void {
  if (!cells) return
  for (const { x, y, kind } of zoneCellIndex(cells).inBounds(bounds)) {
    graphics.fillStyle(ZONE_BRUSH_COLORS[kind], MASK_ALPHA)
    graphics.fillRect(x * ZONE_CELL_SIZE, y * ZONE_CELL_SIZE, ZONE_CELL_SIZE, ZONE_CELL_SIZE)
  }
}
