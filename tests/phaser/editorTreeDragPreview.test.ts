import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

const { treeRenderCalls, destroySprites } = vi.hoisted(() => ({
  treeRenderCalls: [] as Array<{ graphics: object; trees: readonly object[]; canopy: object }>,
  destroySprites: vi.fn(),
}))

vi.mock('phaser', () => ({ default: {
  Scene: class {}, Scale: { Events: { RESIZE: 'resize' } }, Scenes: { Events: { SLEEP: 'sleep', SHUTDOWN: 'shutdown' } },
} }))
vi.mock('@/phaser/rendering/treeRenderer', () => ({
  renderTrees: (graphics: object, trees: readonly object[], _night: boolean, options: { canopyGraphics: object }) => {
    treeRenderCalls.push({ graphics, trees, canopy: options.canopyGraphics })
  },
  destroyTreeSprites: destroySprites,
}))

import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { EditorScene } from '@/phaser/scenes/EditorScene'

function editorPointerFixture(snapshot: AppSnapshot) {
  const dispatch = vi.fn()
  const subscriptions = new Set<(state: AppSnapshot) => void>()
  const scene = new EditorScene({
    snapshot: () => snapshot, dispatch,
    subscribe: listener => {
      subscriptions.add(listener)
      return () => { subscriptions.delete(listener) }
    },
  }, new TrackGeometryService())
  const canvas = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() })
  const events = { on: vi.fn<(event: string, handler: () => void) => void>(), once: vi.fn() }
  vi.stubGlobal('window', new EventTarget())
  onTestFinished(() => { vi.unstubAllGlobals() })
  Object.assign(scene, {
    createRenderResources: vi.fn(), updateCameraForSnapshot: () => false,
    renderSnapshotChanges: vi.fn(), renderChanges: vi.fn(),
    game: { canvas }, input: { on: vi.fn() }, events,
    scale: { on: vi.fn(), transformX: (x: number) => x, transformY: (y: number) => y },
    cameras: { main: { width: 400, height: 400 } },
  })
  scene.create()
  const publish = (state: AppSnapshot) => { for (const listener of subscriptions) listener(state) }
  const touch = (type: 'pointerdown' | 'pointerup') => canvas.dispatchEvent(Object.assign(new Event(type), {
    pointerId: 1, pointerType: 'touch', button: 0, pageX: 400, pageY: 400,
  }))
  const sleep = () => {
    const handler = events.on.mock.calls.find(([event]) => event === 'sleep')?.[1]
    if (!handler) throw new Error('Editor did not subscribe to scene sleep')
    handler()
  }
  return { canvas, dispatch, publish, sleep, touch }
}

function editorSnapshot(tree: { x: number; y: number }): AppSnapshot {
  return {
    mode: 'editor', paused: false, overlay: { type: 'none' }, tracks: [], currentTrack: null,
    editor: createEditorState([], [tree]),
    editorUi: {
      tool: 'tree', sceneryChoice: 'tree', sceneryCopy: tree, surface: 'street', structure: 'surface',
      terrainBrush: { mode: 'raise', radius: 48 }, grid: true, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
    },
    preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
    scoresByTrack: {}, notice: null,
  }
}

it('cancels a captured copy tap when an editor overlay opens', () => {
  const snapshot = editorSnapshot({ x: 50, y: 50 })
  const { canvas, dispatch, publish, touch } = editorPointerFixture(snapshot)

  touch('pointerdown')
  publish({ ...snapshot, overlay: { type: 'editor-menu' } })
  publish(snapshot)
  touch('pointerup')
  expect(dispatch).not.toHaveBeenCalled()

  publish({ ...snapshot, overlay: { type: 'editor-menu' } })
  touch('pointerdown')
  touch('pointerup')
  expect(dispatch).not.toHaveBeenCalled()
  expect(canvas.setPointerCapture).toHaveBeenCalledOnce()

  publish(snapshot)
  touch('pointerdown')
  touch('pointerup')
  expect(dispatch).toHaveBeenCalledOnce()
  expect(dispatch).toHaveBeenCalledWith({ type: 'editor', command: { type: 'add-tree', tree: { x: 200, y: 200 } } })
})

it('discards a captured zone stroke while Drive has the editor asleep', () => {
  const snapshot = editorSnapshot({ x: 50, y: 50 })
  const { dispatch, sleep, touch } = editorPointerFixture({ ...snapshot, editorUi: { ...snapshot.editorUi, tool: 'zone' } })
  touch('pointerdown')
  sleep()
  touch('pointerup')
  expect(dispatch).not.toHaveBeenCalled()

  touch('pointerdown')
  touch('pointerup')
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({
    type: 'editor', command: { type: 'set-scenery-zones', zones: expect.any(Array) },
  })
})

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
