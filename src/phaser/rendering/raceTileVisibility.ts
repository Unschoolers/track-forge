import type { StaticWorldBatch } from './raceTerrainChunks'
import type { GroundViewport, WorldBounds } from '@/presentation/environments/groundTexture'

function raceCameraAxes(view: GroundViewport) {
  const { centerX, centerY, width, height, zoom, rotation } = view
  if (width <= 0 || height <= 0 || zoom <= 0 ||
    ![centerX, centerY, width, height, zoom, rotation].every(Number.isFinite)) return undefined
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  // Include one pixel of slack at the edge of the camera.
  const w = (width / 2 + 1) / zoom
  const h = (height / 2 + 1) / zoom
  const absCos = Math.abs(cos)
  const absSin = Math.abs(sin)
  return { centerX, centerY, cos, sin, absCos, absSin, w, h, worldW: absCos * w + absSin * h, worldH: absSin * w + absCos * h }
}

// Test the full square against both world and camera axes. The padded tile
// window is still resident, so a turn can reveal tiles without rebinding them.
export function raceTileVisibility(view: GroundViewport, size: number) {
  const axes = raceCameraAxes(view)
  if (!axes) return () => true
  const { centerX, centerY, cos, sin, absCos, absSin, w, h, worldW, worldH } = axes
  const half = size / 2
  const projected = half * (absCos + absSin)
  const maxX = worldW + half
  const maxY = worldH + half
  return (left: number, top: number): boolean => {
    const x = left + half - centerX
    const y = top + half - centerY
    return Math.abs(x) <= maxX && Math.abs(y) <= maxY &&
      Math.abs(x * cos - y * sin) <= w + projected &&
      Math.abs(x * sin + y * cos) <= h + projected
  }
}

/** Conservative intersection of a static drawing's world bounds and rotated camera. */
export function raceBoundsVisibility(view: GroundViewport) {
  const axes = raceCameraAxes(view)
  if (!axes) return () => true
  const { centerX, centerY, cos, sin, absCos, absSin, w, h, worldW, worldH } = axes
  return ({ left, top, right, bottom }: WorldBounds): boolean => {
    const halfW = (right - left) / 2
    const halfH = (bottom - top) / 2
    if (!Number.isFinite(left + top + right + bottom) || halfW < 0 || halfH < 0) return true
    const x = left + halfW - centerX
    const y = top + halfH - centerY
    return Math.abs(x) <= worldW + halfW && Math.abs(y) <= worldH + halfH &&
      Math.abs(x * cos - y * sin) <= w + halfW * absCos + halfH * absSin &&
      Math.abs(x * sin + y * cos) <= h + halfW * absSin + halfH * absCos
  }
}

export function updateVisibleGraphics(items: readonly StaticWorldBatch[], visibleInCamera: (bounds: WorldBounds) => boolean): void {
  for (const { graphics, bounds } of items) {
    const visible = visibleInCamera(bounds)
    if (graphics.visible !== visible) graphics.setVisible(visible)
  }
}
