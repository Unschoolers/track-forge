import type Phaser from 'phaser'
import type { TextureBrushCursor } from '@/phaser/input/editorTextureInput'

const BRUSH_OUTLINE = 0x202120
const BRUSH_COLORS = { 0: 0xffdf83, 1: 0xffc29b, 2: 0xe1eef2, 3: 0xffffff }
const OUTLINE_WIDTH = 3
const OUTLINE_ALPHA = 0.8

export function renderTextureBrushCursor(
  graphics: Phaser.GameObjects.Graphics,
  cursor: TextureBrushCursor | undefined,
  zoom: number,
): void {
  if (!cursor) return
  const { position: { x, y }, brush: { material, radius } } = cursor
  graphics.lineStyle(OUTLINE_WIDTH / zoom, BRUSH_OUTLINE, OUTLINE_ALPHA)
  graphics.strokeCircle(x, y, radius)
  graphics.lineStyle(1 / zoom, BRUSH_COLORS[material], 1)
  graphics.strokeCircle(x, y, radius)
}
