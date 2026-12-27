import { clamp } from '@/domain/geometry/math'

// Compute fractures once during the terrain bake. World-space seeds keep
// neighboring atlas tiles continuous even at negative coordinates.
function iceSeed(column: number, row: number): number {
  const hash = Math.imul(column, 73856093) ^ Math.imul(row, 19349663)
  const bits = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b)
  return (bits ^ (bits >>> 16)) >>> 0
}

function icePlate(x: number, y: number) {
  const left = Math.floor(x)
  const top = Math.floor(y)
  let first = Infinity
  let second = Infinity
  let seed = 0
  for (let row = top - 1; row <= top + 1; row++) {
    for (let col = left - 1; col <= left + 1; col++) {
      const bits = iceSeed(col, row)
      const dx = col + .15 + (bits & 255) / 364 - x
      const dy = row + .15 + ((bits >>> 8) & 255) / 364 - y
      const distance = dx * dx + dy * dy
      if (distance < first) {
        second = first
        first = distance
        seed = bits
      } else second = Math.min(second, distance)
    }
  }
  return { seam: Math.sqrt(second) - Math.sqrt(first), thickness: (seed >>> 16) / 65535 }
}

export function winterShoreWriter(data: Uint8ClampedArray) {
  return (offset: number, distance: number, variation: number, x: number, y: number): void => {
    const { seam, thickness } = icePlate((x + y * .37) / 16, (y - x * .23) / 11)
    const margin = 8 + 9 * variation + 14 * thickness - distance
    const fracture = clamp((.13 - seam) * 9, 0, 1)
    const frost = clamp(1 - distance / 15 + thickness * .34 + fracture * .52, 0, 1)
    const rim = clamp(1 - Math.abs(margin) / 2, 0, 1)
    data[offset] = 65 + 153 * frost + 72 * rim
    data[offset + 1] = 153 + 78 * frost + 52 * rim
    data[offset + 2] = 192 + 58 * frost + 28 * rim
    data[offset + 3] = (205 + 46 * frost - 149 * fracture) * clamp(margin + .8, 0, 1)
  }
}
