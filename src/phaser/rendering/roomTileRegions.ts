import type { WorldBounds } from '@/presentation/environments/groundTexture'

const STRIDE = 4
const ALPHA = 3
const GUTTER_PIXELS = 2
const MIN_CLEAR_FRACTION = .125

// Include the gutter on both axes. A nonzero sample there can still reach
// the interior with linear filtering, even when the tile itself looks empty.
function coverage({ data, width }: ImageData, x: number, y: number, size: number) {
  const columns = new Uint8Array(size + GUTTER_PIXELS)
  const rows = new Uint8Array(size + GUTTER_PIXELS)
  for (let row = 0; row < rows.length; row++) {
    let index = ((y + row - 1) * width + x - 1) * STRIDE + ALPHA
    for (let column = 0; column < columns.length; column++, index += STRIDE) {
      if (data[index]) columns[column] = rows[row] = 1
    }
  }
  return { columns, rows }
}

function widestGap(used: Uint8Array) {
  let start = 0
  let left = 0, right = 0
  for (let end = 0; end <= used.length; end++) {
    if (end < used.length && !used[end]) continue
    // Leave a texel beside any painted pixel. The two outer entries are
    // gutters, so the resulting coordinates are relative to the interior.
    const stop = end - GUTTER_PIXELS
    if (stop - start > right - left) {
      left = start
      right = stop
    }
    start = end + 1
  }
  return { left, right, span: right - left }
}

// Never shorten a painted shared edge. Neighbouring quads need the
// same two endpoints so a rotating camera cannot introduce hairline gaps.
function touchesEdge(axis: Uint8Array): boolean {
  return !!(axis[0] || axis[1] || axis[axis.length - GUTTER_PIXELS] || axis[axis.length - 1])
}

function interval(axis: Uint8Array, cross: Uint8Array, size: number) {
  if (touchesEdge(cross)) return { start: 0, end: size, gap: { left: 0, right: 0, span: 0 } }
  const start = Math.max(0, axis.indexOf(1) - GUTTER_PIXELS)
  const end = Math.min(size, axis.lastIndexOf(1) + 1)
  return { start, end, gap: widestGap(axis) }
}

/** Trim empty margins and at most one wide clear strip per layer. */
export function roomTileRegions(pixels: ImageData | undefined, x: number, y: number, size: number): WorldBounds[] {
  if (!pixels) return [{ left: 0, top: 0, right: size, bottom: size }]
  // A single painted corner touches both axes, so interval() must keep
  // both full edges. This also avoids allocating the two coverage arrays.
  const { data, width } = pixels
  const first = (y * width + x) * STRIDE + ALPHA
  const last = first + (size - 1) * width * STRIDE
  const right = (size - 1) * STRIDE
  if (data[first] || data[first + right] || data[last] || data[last + right]) {
    return [{ left: 0, top: 0, right: size, bottom: size }]
  }
  const { columns, rows } = coverage(pixels, x, y, size)
  if (!columns.includes(1)) return []
  const across = interval(columns, rows, size), down = interval(rows, columns, size)
  const vertical = across.gap.span >= down.gap.span
  const gap = vertical ? across.gap : down.gap
  const box = { left: across.start, top: down.start, right: across.end, bottom: down.end }
  if (gap.span < size * MIN_CLEAR_FRACTION) return [box]
  const regions: WorldBounds[] = []
  if (gap.left > 0) regions.push(vertical ? { ...box, right: gap.left } : { ...box, bottom: gap.left })
  if (gap.right < size) regions.push(vertical ? { ...box, left: gap.right } : { ...box, top: gap.right })
  return regions
}
