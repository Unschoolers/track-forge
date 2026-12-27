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
    const margin = 8 + 20 * variation + 2 * Math.sin(x * .29 + y * .23) - distance
    if (margin < -1) return
    const { seam, thickness } = icePlate((x + y * .37) / 20 + variation * .45, (y - x * .23) / 14 - variation * .4)
    const fracture = clamp((.16 - seam) * 7, 0, 1)
    const edge = clamp((margin + 1 - 1.4 * fracture) / 3, 0, 1)
    const frost = clamp(1 - distance / 24 + thickness * .45, 0, 1)
    const rim = clamp(1 - Math.abs(margin - 2) / 3, 0, 1)
    data[offset] = 88 + 126 * frost + 38 * rim - 45 * fracture
    data[offset + 1] = 154 + 72 * frost + 30 * rim - 23 * fracture
    data[offset + 2] = 190 + 53 * frost + 18 * rim
    data[offset + 3] = (169 + 77 * frost - 121 * fracture) * edge
  }
}
