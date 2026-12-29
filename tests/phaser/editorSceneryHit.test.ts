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

  it('samples the rotated roof before preferring a neighbor through its transparent margin', () => {
    const roof = mask((_x, y) => y >= 104 && y <= 152)
    const front = mask(() => true)
    const bitmap = vi.spyOn(sceneryArt, 'getSceneryBitmap').mockImplementation(frame =>
      frame === 'city-house' ? roof.bitmap : front.bitmap)
    const editor = createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [house, building] })

    expect(findSceneryHit(editor, { x: 25, y: 0 }, 1)?.source).toBe(building)
    expect(bitmap).toHaveBeenNthCalledWith(1, 'city-house', false)
    expect(roof.getImageData).toHaveBeenCalledWith(128, 58, 1, 1)
    expect(front.getImageData).toHaveBeenCalledWith(50, 128, 1, 1)
  })

  it('includes the rotated roof in the editor’s touch bounds', () => {
    const angled = { ...house, rotation: 45 }
    const editor = createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [angled] })

    expect(findSceneryHit(editor, { x: 65, y: 0 }, 1)?.source).toBe(angled)
    expect(findSceneryHit(editor, { x: 85, y: 0 }, 1)).toBeUndefined()
  })

  it.each(['city-bus-stop', 'city-trash-bin'] as const)('includes rotated %s art in the editor touch bounds', kind => {
    const prop: SceneryProp = { kind, facing: 'north', rotation: 45, variant: 1, x: 0, y: 0 }
    const editor = createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [prop] })

    expect(findSceneryHit(editor, { x: 20, y: 20 }, 1)?.source).toBe(prop)
    expect(findSceneryHit(editor, { x: 80, y: 0 }, 1)).toBeUndefined()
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
