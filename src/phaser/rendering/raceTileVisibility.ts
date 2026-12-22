import type { GroundViewport } from '@/presentation/environments/groundTexture'

// Test the full square against both world and camera axes. The padded tile
// window is still resident, so a turn can reveal tiles without rebinding them.
export function raceTileVisibility(view: GroundViewport, size: number) {
  const { centerX, centerY, width, height, zoom, rotation } = view
  if (width <= 0 || height <= 0 || zoom <= 0 ||
    ![centerX, centerY, width, height, zoom, rotation].every(Number.isFinite)) return () => true
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  const half = size / 2
  const projected = half * (Math.abs(cos) + Math.abs(sin))
  // Include one pixel of slack at the edge of the camera.
  const w = (width / 2 + 1) / zoom
  const h = (height / 2 + 1) / zoom
  const maxX = Math.abs(cos) * w + Math.abs(sin) * h + half
  const maxY = Math.abs(sin) * w + Math.abs(cos) * h + half
  return (left: number, top: number): boolean => {
    const x = left + half - centerX
    const y = top + half - centerY
    return Math.abs(x) <= maxX && Math.abs(y) <= maxY &&
      Math.abs(x * cos - y * sin) <= w + projected &&
      Math.abs(x * sin + y * cos) <= h + projected
  }
}
