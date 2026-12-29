// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { paintReviewMap } from '@/presentation/environments/editorReviewMap'

function fixture() {
  const points = [
    { x: -120, y: 0, surface: 'street' as const },
    { x: 0, y: 80, surface: 'street' as const },
    { x: 140, y: 0, surface: 'street' as const },
  ]
  const editor = createEditorState(points, [], undefined, undefined)
  return { editor, geometry: buildTrackGeometry(editor) }
}

function canvasFixture() {
  const calls: string[] = []
  const context = {
    save: () => calls.push('save'), restore: () => calls.push('restore'),
    setTransform: () => calls.push('transform'), fillRect: () => calls.push('rect'),
    beginPath: () => calls.push('path'), moveTo: () => undefined, lineTo: () => undefined,
    closePath: () => undefined, fill: () => calls.push('fill'), stroke: () => calls.push('stroke'),
    arc: () => calls.push('arc'), translate: () => undefined, rotate: () => undefined,
    drawImage: () => calls.push('image'), setLineDash: () => undefined,
    fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1, lineJoin: 'round', lineCap: 'round',
  }
  const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 480, getContext: () => context })
  return { canvas, calls }
}

describe('paintReviewMap', () => {
  it('paints a bounded top-down map and marks an arbitrary focus', () => {
    const { canvas, calls } = canvasFixture()
    const source = fixture()
    const generator = paintReviewMap(canvas, source, [], { x: 32, y: -18 })
    let result = generator.next()
    while (!result.done) result = generator.next()
    expect(calls).toContain('rect')
    expect(calls).toContain('stroke')
    expect(calls.filter(call => call === 'arc')).toHaveLength(2)
  })

  it('returns cleanly when a 2D context is unavailable', () => {
    const source = fixture()
    const canvas = Object.assign(document.createElement('canvas'), { getContext: () => null })
    expect(paintReviewMap(canvas, source, []).next()).toEqual({ done: true, value: undefined })
  })

  it('slices large active zone footprints into bounded batches', () => {
    const { canvas } = canvasFixture()
    const source = fixture()
    const editor = {
      ...source.editor,
      sceneryZones: Array.from({ length: 1025 }, (_, x) => ({ x, y: 0, kind: 'forest' as const, density: 60, seed: 1 })),
    }
    const generator = paintReviewMap(canvas, { ...source, editor }, [])
    expect(generator.next().done).toBe(false)
    expect(generator.next().done).toBe(false)
  })
})
