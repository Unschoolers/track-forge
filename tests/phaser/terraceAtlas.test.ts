// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { prepareTerrainTerraceArt, terrainTerraceArt } from '@/presentation/environments/terraceAtlas'
import { createGroundTileRandom } from '@/presentation/environments/groundTexture'

// Keep the pixel transform real and isolate it from browser-specific vector rasterization.
vi.mock('@/presentation/environments/cityscape/terraceArt', () => ({ cityStrip() {}, cityDetail() {} }))
vi.mock('@/presentation/environments/desert/terraceArt', () => ({ desertStrip() {}, desertDetail() {} }))

const { sheets, finished } = vi.hoisted(() => ({
  sheets: [] as HTMLCanvasElement[],
  finished: [] as Uint8ClampedArray[],
}))

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas(width: number, height: number) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    sheets.push(canvas)
    const context = {
      canvas,
      scale() {}, save() {}, restore() {}, translate() {}, beginPath() {}, rect() {}, clip() {}, drawImage() {}, fillRect() {},
      createLinearGradient() { return { addColorStop() {} } },
      getImageData() {
        const data = new Uint8ClampedArray(width * height * 4)
        for (let row = 0; row < height; row += 2) data.set([64, 128, 255, 200], row * width * 4)
        return { data }
      },
      putImageData(image: ImageData) { finished.push(image.data) },
    }
    return { context, canvas }
  },
}))

it('keeps continuous grain across slices and transparent rows, reusing only a completed matching sheet', () => {
  const work = prepareTerrainTerraceArt('cityscape', true)
  expect(work.next().done).toBe(false)
  expect(finished).toHaveLength(0)
  for (const _step of work) { /* finish the scheduled preload */ }
  const canvas = terrainTerraceArt('cityscape', true)
  expect(canvas).toBe(sheets[0])
  expect(finished).toHaveLength(1)

  const random = createGroundTileRandom(97541, 1241)
  let previous = 0
  const pixels = finished[0]
  if (!pixels) throw new Error('Missing painted pixels')
  for (let row = 0; row < canvas.height; row += 2) {
    const grain = random()
    const value = previous + ((grain - .5) - previous) / 7
    previous = Math.fround(value)
    const light = .815 + .37 * grain + value * .3
    const offset = row * canvas.width * 4
    expect(pixels.slice(offset, offset + 4)).toEqual(new Uint8ClampedArray([64 * light, 128 * light, 255 * light, 200]))
  }

  const cancelled = prepareTerrainTerraceArt('desert', true)
  expect(cancelled.next().done).toBe(false)
  cancelled.return(canvas)
  expect(terrainTerraceArt('cityscape', true)).toBe(canvas)
  const desert = terrainTerraceArt('desert', true)
  expect(desert).not.toBe(sheets[1])
  expect(terrainTerraceArt('desert', false)).not.toBe(desert)
  expect(terrainTerraceArt('cityscape', true)).not.toBe(canvas)
  expect(finished).toHaveLength(4)
})
