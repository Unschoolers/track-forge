// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import type { Tree } from '@/domain/model'
import type { SceneryProp } from '@/domain/track/trackEnvironment'
import { findSceneryHit } from '@/phaser/input/editorSceneryHit'
import * as sceneryArt from '@/presentation/environments/sceneryBitmapArt'

const house: SceneryProp = { kind: 'city-house', facing: 'west', variant: 1, x: 0, y: 0 }
const building: SceneryProp = { kind: 'city-building', variant: 1, x: 60, y: 0 }

function mask(opaque: (x: number, y: number) => boolean) {
  const bitmap = document.createElement('canvas')
  bitmap.width = 256
  bitmap.height = 256
  const getImageData = vi.fn((x: number, y: number) => ({
    data: Uint8ClampedArray.of(0, 0, 0, opaque(x, y) ? 255 : 0),
  }))
  Object.defineProperty(bitmap, 'getContext', { value: () => ({ getImageData }) })
  return { bitmap, getImageData }
}

describe('scenery hit priority', () => {
  afterEach(() => vi.restoreAllMocks())

  it('prefers the visible neighbor through a directed prop’s transparent margin', () => {
    const side = mask(x => x >= 104 && x <= 152)
    const front = mask(() => true)
    const bitmap = vi.spyOn(sceneryArt, 'getSceneryBitmap').mockImplementation(frame =>
      frame === 'city-house-side-1' ? side.bitmap : front.bitmap)
    const editor = createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [house, building] })

    expect(findSceneryHit(editor, { x: 25, y: 0 }, 1)?.source).toBe(building)
    expect(bitmap).toHaveBeenNthCalledWith(1, 'city-house-side-1', false)
    expect(side.getImageData).toHaveBeenCalledWith(197, 128, 1, 1)
    expect(front.getImageData).toHaveBeenCalledWith(50, 128, 1, 1)
  })

  it('samples a mirrored side and an inverse-rotated canopy in their painted orientations', () => {
    const bear: SceneryProp = { kind: 'kids-teddy', facing: 'east', variant: 1, x: 0, y: 0 }
    const tree: Tree = { x: 50, y: 0, rotation: 90, variant: 1 }
    const side = mask(x => x < 110)
    const canopy = mask((_x, y) => y > 150)
    vi.spyOn(sceneryArt, 'getSceneryBitmap').mockImplementation(frame =>
      frame === 'kids-teddy-side-1' ? side.bitmap : canopy.bitmap)
    const editor = createEditorState([], [tree], undefined, undefined, { environmentId: 'kids-room', scenery: [bear] })

    expect(findSceneryHit(editor, { x: 10, y: 0 }, 1)?.source).toBe(bear)
    expect(side.getImageData).toHaveBeenCalledWith(101, 128, 1, 1)
    expect(canopy.getImageData).not.toHaveBeenCalled()

    expect(findSceneryHit(editor, { x: 4, y: 0 }, 1)?.source).toBe(tree)
    expect(canopy.getImageData).toHaveBeenCalledOnce()
  })

  it('skips the pixel read for a single generous hit and overlapping undirected props', () => {
    const bitmap = vi.spyOn(sceneryArt, 'getSceneryBitmap')
    const solo = createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [house] })
    const overlap = createEditorState([], [], undefined, undefined, {
      environmentId: 'cityscape', scenery: [{ kind: 'city-house', x: 0, y: 0 }, building],
    })

    expect(findSceneryHit(solo, { x: 52, y: 0 }, 1)?.source).toBe(house)
    expect(findSceneryHit(overlap, { x: 25, y: 0 }, 1)?.index).toBe(0)
    expect(bitmap).not.toHaveBeenCalled()
  })

  it('keeps the existing tree and later-prop tie priorities when no art is painted', () => {
    const empty = mask(() => false)
    vi.spyOn(sceneryArt, 'getSceneryBitmap').mockReturnValue(empty.bitmap)
    const other = { ...building, x: 0 }
    const appearance = { environmentId: 'cityscape', scenery: [house, other] } as const
    const tree = { x: 0, y: 0 }
    const point = { x: 0, y: 0 }

    expect(findSceneryHit(createEditorState([], [tree], undefined, undefined, appearance), point, 1)?.source).toBe(tree)
    expect(findSceneryHit(createEditorState([], [], undefined, undefined, appearance), point, 1)?.source).toBe(other)
  })
})
