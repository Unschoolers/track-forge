export const HALF_SCALE = .5
export type NormalKind = 'height' | 'wave'
export type NormalPolicy =
  | { readonly kind: NormalKind; readonly cells?: readonly NormalKind[]; readonly scale: 1 | typeof HALF_SCALE }
  | { readonly kind: 'none'; readonly reason: string }

const RGBA = 4
const BLUE = 2
const ALPHA = 3
const MAX = 255
const MID = 127.5
const VISIBLE = 128
const LUMA = { red: .2126, green: .7152, blue: .0722 }
// Same tolerance as scripts/validate-normal-maps.py for rounded RGB unit vectors.
const UNIT_ERROR = .008
// Variation in 8-bit tangent channels. Ignore sub-code noise on neutral surfaces.
const MIN_SPREAD = 1
const MIN_ALIGNMENT = .2
const MIN_SIDE = 3
const HALF_TURNS_PER_CIRCLE = 2
const TAU = HALF_TURNS_PER_CIRCLE * Math.PI
const PIXEL_CENTER = .5
const CROSS_WAVES = 2
const WAVE_PHASE = .7
const WAVE_FREQUENCY = 3

function brightness(data: Uint8ClampedArray, i: number) {
  return (data[i] ?? 0) * LUMA.red + (data[i + 1] ?? 0) * LUMA.green + (data[i + BLUE] ?? 0) * LUMA.blue
}

function newAxis() {
  return { sum: 0, squares: 0, projection: 0, energy: 0 }
}

function sample(axis: ReturnType<typeof newAxis>, slope: number, expected: number) {
  axis.sum += slope
  axis.squares += slope * slope
  axis.projection += slope * expected
  axis.energy += expected * expected
}

function alignment(stats: ReturnType<typeof newAxis>) {
  if (!stats.energy) return null
  return stats.projection / Math.sqrt(stats.energy * Math.max(1, stats.squares))
}

function measure(source: Uint8ClampedArray, normal: Uint8ClampedArray, width: number, kind: NormalKind) {
  const height = source.length / RGBA / width
  const horizontal = newAxis(), vertical = newAxis()
  const stride = width * RGBA
  let visible = 0
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * stride + x * RGBA
      if ((source[i + ALPHA] ?? 0) < VISIBLE) continue
      const red = (normal[i] ?? 0) - MID
      const green = (normal[i + 1] ?? 0) - MID
      if (kind === 'wave') {
        // The two dominant harmonics of wave_normal_cell are independent of water color.
        const u = TAU * (x + PIXEL_CENTER) / width, v = TAU * (y + PIXEL_CENTER) / height
        sample(horizontal, red, -Math.cos(CROSS_WAVES * u + v))
        sample(vertical, green, -Math.cos(u - WAVE_FREQUENCY * v + WAVE_PHASE))
      } else {
        // Image rows run down, tangent Y points up. Never compare across a cell seam.
        sample(horizontal, red, brightness(source, i - RGBA) - brightness(source, i + RGBA))
        sample(vertical, green, brightness(source, i + stride) - brightness(source, i - stride))
      }
      visible++
    }
  }
  const variance = (stats: ReturnType<typeof newAxis>) => {
    const mean = stats.sum / visible
    return stats.squares / visible - mean * mean
  }
  const spread = visible ? Math.sqrt(Math.max(0, variance(horizontal) + variance(vertical))) : 0
  return { visible, spread, x: alignment(horizontal), y: alignment(vertical) }
}

function validateVectors(data: Uint8ClampedArray) {
  for (let i = 0; i < data.length; i += RGBA) {
    const x = (data[i] ?? 0) - MID
    const y = (data[i + 1] ?? 0) - MID
    const z = (data[i + BLUE] ?? 0) - MID
    if (data[i + ALPHA] !== MAX) return `transparent normal at pixel ${i / RGBA}`
    if (z < 0) return `inverted Z at pixel ${i / RGBA}`
    const length = Math.sqrt(x * x + y * y + z * z) / MID
    if (Math.abs(length - 1) > UNIT_ERROR) return `invalid normal length at pixel ${i / RGBA}`
  }
  return undefined
}

export function checkNormalCell(source: Uint8ClampedArray, normal: Uint8ClampedArray, width: number, kind: NormalKind) {
  const height = source.length / RGBA / width
  if (source.length !== normal.length || !Number.isInteger(width) || !Number.isInteger(height) ||
      Math.min(width, height) < MIN_SIDE) throw new Error('Invalid normal cell dimensions')
  const issues: string[] = []
  const invalid = validateVectors(normal)
  if (invalid) issues.push(invalid)
  const result = measure(source, normal, width, kind)
  if (!result.visible) issues.push('no visible surface')
  else if (result.spread < MIN_SPREAD) issues.push('flat normal map')
  else {
    if (result.x !== null && result.x < MIN_ALIGNMENT) issues.push('inverted or misaligned X (red)')
    if (result.y !== null && result.y < MIN_ALIGNMENT) issues.push('inverted or misaligned Y (green)')
  }
  return { ...result, issues }
}
