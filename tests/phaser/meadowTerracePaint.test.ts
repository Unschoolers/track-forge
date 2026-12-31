// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { prepareTerrainTerraceArt } from '@/presentation/environments/terraceAtlas'

const batches = vi.hoisted(() => ({ paths: 0, resolved: 0, gutters: 0 }))

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({
  createArtCanvas(width: number, height: number) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = {
      canvas,
      scale() {}, save() {}, restore() {}, translate() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {},
      ellipse() {}, lineTo() {}, closePath() {},
      stroke() { batches.paths++ },
      fill() { batches.paths++ },
      drawImage() { batches.gutters++ },
      createLinearGradient() { return { addColorStop() {} } },
      getImageData() {
        batches.resolved = batches.paths
        return { data: new Uint8ClampedArray(4) }
      },
    }
    return { context, canvas }
  },
}))

it('resolves partial Meadow drawing batches before the first gutter copy', () => {
  const work = prepareTerrainTerraceArt('grass', true)
  expect(work.next().done).toBe(false)
  const first = batches.resolved
  expect(first).toBeGreaterThan(0)
  expect(batches.gutters).toBe(0)
  expect(work.next().done).toBe(false)
  expect(batches.resolved).toBeGreaterThan(first)
  expect(batches.gutters).toBe(0)
  work.return(document.createElement('canvas'))
})
