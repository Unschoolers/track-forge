import { describe, expect, it } from 'vitest'
import { checkNormalCell } from '../../qa/visual/normalCheck'

const SIZE = 12
const HEIGHT_BASE = 40
const HEIGHT_STEP = 8
const NORMAL_SCALE = 127.5

function chevron(index: number): number {
  return index <= SIZE / 2 ? index : SIZE - index
}

function surfaceHeight(x: number, y: number): number {
  return HEIGHT_BASE + HEIGHT_STEP * (chevron(x) + chevron(y))
}

function sourceCell(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const offset = (y * SIZE + x) * 4
      const height = surfaceHeight(x, y)
      pixels[offset] = height
      pixels[offset + 1] = height
      pixels[offset + 2] = height
      pixels[offset + 3] = 255
    }
  }
  return pixels
}

function normalCell(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4)
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = surfaceHeight(x + 1, y) - surfaceHeight(x - 1, y)
      const dy = surfaceHeight(x, y + 1) - surfaceHeight(x, y - 1)
      pixels.set([...encodeNormal(-dx, dy, 255), 255], (y * SIZE + x) * 4)
    }
  }
  return pixels
}

function encodeNormal(x: number, y: number, z: number): readonly [number, number, number] {
  const length = Math.hypot(x, y, z)
  return [
    ((x / length) + 1) * NORMAL_SCALE,
    ((y / length) + 1) * NORMAL_SCALE,
    ((z / length) + 1) * NORMAL_SCALE,
  ]
}

function check(normal: Uint8ClampedArray = normalCell()) {
  return checkNormalCell(sourceCell(), normal, SIZE, 'height')
}

describe('height normal cell check', () => {
  it('accepts a matching chevron height and normal field', () => {
    expect(check().issues).toEqual([])
  })

  it.each([[0, 0], [-1, 1]])('rejects a constant tilt (%i, %i)', (x, y) => {
    const normal = normalCell()
    const color = [...encodeNormal(x, y, 1), 255]
    for (let i = 0; i < normal.length; i += 4) normal.set(color, i)
    expect(check(normal).issues).toContain('flat normal map')
  })

  it.each([[0, 'X'], [1, 'Y'], [2, 'Z']] as const)('detects an inverted channel %i', (channel, axis) => {
    const normal = normalCell()
    for (let i = channel; i < normal.length; i += 4) normal[i] = 255 - (normal[i] ?? 0)
    expect(check(normal).issues.join()).toContain(axis)
  })

  it('rejects non-unit vectors even in the outer border', () => {
    const normal = normalCell()
    normal.set([255, 255, 255, 255])
    expect(check(normal).issues.join()).toContain('invalid normal length')
  })

  it('rejects a normal buffer with an invalid length', () => {
    const normal = normalCell().slice(0, -1)
    expect(() => check(normal)).toThrow(/dimensions/)
  })
})

it('checks water against wave direction even with a uniform diffuse color', () => {
  const source = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255)
  const waves = new Uint8ClampedArray(source.length)
  const angle = (index: number) => 2 * Math.PI * (index + .5) / SIZE
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const a = Math.cos(2 * angle(x) + angle(y))
      const b = Math.cos(angle(x) - 3 * angle(y) + .7)
      waves.set([...encodeNormal(-a, -b, 10), 255], (y * SIZE + x) * 4)
    }
  }
  expect(checkNormalCell(source, waves, SIZE, 'wave').issues).toEqual([])
  for (let i = 1; i < waves.length; i += 4) waves[i] = 255 - (waves[i] ?? 0)
  expect(checkNormalCell(source, waves, SIZE, 'wave').issues.join()).toContain('Y (green)')
})
