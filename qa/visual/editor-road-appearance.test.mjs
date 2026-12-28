import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertRoadAppearanceRestored } from './editor-road-appearance.mjs'

const original = [
  [43, 47, 57], [48, 52, 62], [54, 58, 67], [60, 63, 72],
  [65, 68, 74], [50, 54, 65], [61, 65, 70], [48, 52, 60],
]

test('retains the road across small raster changes and a few interrupted probes', () => {
  const returned = original.map((pixel, index) => index < 2 ? [100, 120, 140] : pixel.map(channel => channel + 3))
  assert.doesNotThrow(() => assertRoadAppearanceRestored(original, returned))
})

test('detects missing asphalt and the flat road fill observed after returning from a drive', () => {
  for (const fill of [[0, 0, 0], [72, 78, 86]]) {
    assert.throws(() => assertRoadAppearanceRestored(original, original.map(() => fill)), /Return road texture matched/)
  }
})
