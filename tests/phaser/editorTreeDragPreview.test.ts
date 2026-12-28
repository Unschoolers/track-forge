import { describe, expect, it, vi } from 'vitest'

const { treeRenderCalls, destroySprites } = vi.hoisted(() => ({
  treeRenderCalls: [] as Array<{ graphics: object; trees: readonly object[]; canopy: object }>,
  destroySprites: vi.fn(),
}))

vi.mock('phaser', () => ({ default: { Scene: class {} } }))
vi.mock('@/phaser/rendering/treeRenderer', () => ({
  renderTrees: (graphics: object, trees: readonly object[], _night: boolean, options: { canopyGraphics: object }) => {
    treeRenderCalls.push({ graphics, trees, canopy: options.canopyGraphics })
  },
  destroyTreeSprites: destroySprites,
}))

import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { EditorScene } from '@/phaser/scenes/EditorScene'

describe('editor tree drag preview', () => {
  it('keeps committed trees untouched across moves, then restores them on cancellation', () => {
    treeRenderCalls.length = 0
    destroySprites.mockClear()
    const committedShadow = { clear: vi.fn() }
    const committedCanopy = { clear: vi.fn() }
    const previewShadow = { clear: vi.fn() }
    const previewCanopy = { clear: vi.fn() }
    const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: EMPTY_TERRAIN,
      points: [{ x: -500, y: -50, surface: 'dirt' }, { x: 500, y: -50, surface: 'dirt' }] })
    const renderProps = vi.fn()
    const props = [{ kind: 'desert-cactus', x: 20, y: 130 }] as const
    const authoredTrees = [{ x: 50, y: 50 }, { x: 180, y: 180 }]
    let preview: { type: 'tree'; index: number; position: { x: number; y: number } } | null = null
    const scene = new EditorScene({} as never, {} as never) as unknown as {
      sceneryGraphics: object
      treeCanopyGraphics: object
      treePreviewGraphics: object
      treePreviewCanopyGraphics: object
      currentSnapshot: object
      editorInput: { sceneryPreview: () => typeof preview }
      cameras: { main: { width: number; height: number } }
      editorCamera: { x: number; y: number; zoom: number }
      pixelRatio: () => number
      trackGeometry: () => typeof geometry
      refreshTreePreview: (previous: typeof preview) => void
    }
    Object.assign(scene, {
      environmentSceneryRenderer: { render: renderProps },
      sceneryGraphics: committedShadow,
      treeCanopyGraphics: committedCanopy,
      treePreviewGraphics: previewShadow,
      treePreviewCanopyGraphics: previewCanopy,
      currentSnapshot: {
        editor: { trees: authoredTrees, scenery: props, environmentId: 'desert' },
        currentTrack: null,
        sceneryRotationPreview: undefined,
      },
      editorInput: { sceneryPreview: () => preview },
      cameras: { main: { width: 400, height: 300 } },
      editorCamera: { x: 0, y: 0, zoom: 1 },
      pixelRatio: () => 1,
      trackGeometry: () => geometry,
    })

    preview = { type: 'tree', index: 0, position: { x: 80, y: 80 } }
    scene.refreshTreePreview(null)
    expect(treeRenderCalls).toHaveLength(2)
    expect(treeRenderCalls[0]).toMatchObject({ graphics: committedShadow, trees: [authoredTrees[1]], canopy: committedCanopy })
    expect(treeRenderCalls[1]).toMatchObject({ graphics: previewShadow, trees: [{ x: 80, y: 80 }], canopy: previewCanopy })

    const firstPreview = preview
    preview = { type: 'tree', index: 0, position: { x: 120, y: 130 } }
    scene.refreshTreePreview(firstPreview)
    expect(treeRenderCalls).toHaveLength(3)
    expect(treeRenderCalls[2]).toMatchObject({ graphics: previewShadow, trees: [{ x: 120, y: 130 }], canopy: previewCanopy })
    expect(treeRenderCalls.filter(call => call.graphics === committedShadow)).toHaveLength(1)

    const lastPreview = preview
    preview = null
    scene.refreshTreePreview(lastPreview)
    expect(renderProps.mock.lastCall?.[2]).toEqual(props)
    expect(treeRenderCalls).toHaveLength(4)
    expect(treeRenderCalls[3]).toMatchObject({ graphics: committedShadow, trees: authoredTrees, canopy: committedCanopy })
    expect(destroySprites).toHaveBeenCalledWith(previewShadow)
    expect(destroySprites).toHaveBeenCalledWith(previewCanopy)
  })
})
