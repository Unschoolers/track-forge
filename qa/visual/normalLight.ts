const RGBA = 4
const BLUE = 2
const ALPHA = 3
const CHANNEL_MAX = 255
const NORMAL_CENTER = 128
const LIGHT_SIDE = .7
const LIGHT_FRONT = .6
const LIGHT_LENGTH = Math.hypot(LIGHT_SIDE, LIGHT_SIDE, LIGHT_FRONT)
const FLAT_LIGHT = LIGHT_FRONT / LIGHT_LENGTH
const RELIEF_GAIN = 1.5

function lightResponse(x: number, y: number, z: number, side: number): number {
  const length = Math.hypot(x, y, z)
  if (length === 0) return 0
  const lambert = Math.max(0, ((y - x) * side + z * LIGHT_FRONT) / (length * LIGHT_LENGTH))
  return (lambert - FLAT_LIGHT) * RELIEF_GAIN
}

function shadeChannel(color: number, relief: number): number {
  // Ease highlights into the available headroom to preserve detail in bright art.
  const headroom = relief > 0 ? 1 - color / CHANNEL_MAX : 1
  return color * (1 + relief * headroom)
}

export function lightNormal(
  diffuse: Uint8ClampedArray,
  normal: Uint8ClampedArray,
  direction: 'northwest' | 'southeast',
): Uint8ClampedArray<ArrayBuffer> {
  if (diffuse.length !== normal.length || diffuse.length % RGBA !== 0) {
    throw new RangeError('Diffuse and normal cells must contain matching RGBA pixels')
  }
  const lit = new Uint8ClampedArray(diffuse)
  // Tangent-space X increases rightward and Y upward. Both lights face the artwork.
  const side = direction === 'northwest' ? LIGHT_SIDE : -LIGHT_SIDE
  for (let offset = 0; offset < lit.length; offset += RGBA) {
    if (lit[offset + ALPHA] === 0) continue
    const x = (normal[offset] ?? NORMAL_CENTER) - NORMAL_CENTER
    const y = (normal[offset + 1] ?? NORMAL_CENTER) - NORMAL_CENTER
    const z = (normal[offset + BLUE] ?? NORMAL_CENTER) - NORMAL_CENTER
    const relief = lightResponse(x, y, z, side)
    lit[offset] = shadeChannel(lit[offset] ?? 0, relief)
    lit[offset + 1] = shadeChannel(lit[offset + 1] ?? 0, relief)
    lit[offset + BLUE] = shadeChannel(lit[offset + BLUE] ?? 0, relief)
  }
  return lit
}
