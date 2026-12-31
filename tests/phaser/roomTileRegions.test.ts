import { expect, it } from 'vitest'
import { roomTileRegions } from '@/phaser/rendering/roomTileRegions'

const size = 128
const tileX = 73, tileY = 51
const width = 320, height = 240

function page(): ImageData {
  return { width, height, colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4).fill(255) }
}

function pixel(x: number, y: number) {
  return ((y + tileY) * width + x + tileX) * 4 + 3
}

it('keeps a fully painted tile intact', () => {
  expect(roomTileRegions(page(), tileX, tileY, size)).toEqual([{ left: 0, top: 0, right: size, bottom: size }])
})

it.each(['vertical', 'horizontal'])('skips only the wide %s gap, preserving faint edges and gutter bleed', orientation => {
  const pixels = page()
  const index = (i: number, j: number) => orientation === 'vertical' ? pixel(i, j) : pixel(j, i)
  for (let i = -1; i <= size; i++) {
    for (let j = -1; j <= size; j++) pixels.data[index(i, j)] = 0
  }
  // These samples alone should retain the tile edges, including the gutters.
  for (const i of [-1, 28, 100, size]) {
    for (const j of [11, 52, 84, size - 11]) pixels.data[index(i, j)] = 1
  }

  const regions = roomTileRegions(pixels, tileX, tileY, size)
  expect(regions).toEqual(orientation === 'vertical' ? [
    { left: 0, top: 0, right: 30, bottom: size }, { left: 99, top: 0, right: size, bottom: size },
  ] : [
    { left: 0, top: 0, right: size, bottom: 30 }, { left: 0, top: 99, right: size, bottom: size },
  ])
})

it('retains a one-texel fringe where only the two outer gutter pixels are painted', () => {
  const pixels = page()
  for (let x = -1; x <= size; x++) {
    for (let y = -1; y <= size; y++) pixels.data[pixel(x, y)] = 0
  }
  pixels.data[pixel(-1, 10)] = 1
  pixels.data[pixel(size, size - 10)] = 1
  expect(roomTileRegions(pixels, tileX, tileY, size)).toEqual([
    { left: 0, top: 0, right: 1, bottom: size }, { left: size - 1, top: 0, right: size, bottom: size },
  ])
})

it('keeps complete painted edges to avoid cracks at fractional camera rotations', () => {
  const pixels = page()
  for (let x = 20; x < 110; x++) {
    for (let y = -1; y <= size; y++) pixels.data[pixel(x, y)] = 0
  }
  expect(roomTileRegions(pixels, tileX, tileY, size)).toEqual([{ left: 0, top: 0, right: size, bottom: size }])
  pixels.data.fill(0)
  expect(roomTileRegions(pixels, tileX, tileY, size)).toEqual([])
})

it.each([[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]])('keeps both edges when only corner (%i, %i) has faint ink', (x, y) => {
  const pixels = page()
  pixels.data.fill(0)
  pixels.data[pixel(x, y)] = 1
  expect(roomTileRegions(pixels, tileX, tileY, size)).toEqual([{ left: 0, top: 0, right: size, bottom: size }])
})
