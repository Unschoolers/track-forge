import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { EditorExitFlow } from '@/application/editor/editorExitFlow'
import { EditorSession } from '@/application/editor/editorSession'
import { TrackLibraryService } from '@/application/library/trackLibraryService'
import type { TrackStore } from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { createStarterTrack } from '@/domain/track/starterTrack'

it('guards only active editor drafts and discards a missing persisted record before resuming navigation', () => {
  const draft = createStarterTrack(asTrackId('missing-baseline'), 1)
  const store: TrackStore = {
    find: vi.fn(() => undefined), list: () => [], save: vi.fn(() => true), remove: () => false,
  }
  const library = new TrackLibraryService({
    trackStore: store,
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    createId: () => asTrackId('copy'), now: () => 500,
  })
  let state: AppSnapshot = {
    mode: 'home', paused: false, overlay: { type: 'none' },
    currentTrack: draft, tracks: [],
    editor: createEditorState(draft.points, draft.trees, draft.start, draft.terrain, draft),
    editorUi: {
      tool: 'draw', surface: 'street', structure: 'overpass',
      terrainBrush: { mode: 'raise', radius: 48 }, grid: false,
      cameraRequest: null, selectedCrossing: null, selectedPoint: null,
    },
    preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
    scoresByTrack: {}, notice: null,
  }
  const dispatch = vi.fn()
  const flow = new EditorExitFlow({
    geometry: new TrackGeometryService(),
    snapshot: () => state,
    update: next => { state = next },
    dispatch,
    editorSession: new EditorSession(store, () => 500),
    library, trackStore: store,
    librarySnapshot: () => ({ tracks: library.list(), scoresByTrack: {} }),
    creator: () => undefined,
    now: () => 500,
    applyTrackMutation: () => { throw new Error('Discard must not create a track') },
    persist: () => { throw new Error('Discard must not persist a track') },
  })
  const home = state
  expect(flow.intercept({ type: 'go-home' })).toBe(false)
  expect(state).toBe(home)
  expect(store.find).not.toHaveBeenCalled()

  state = { ...state, mode: 'editor' }
  expect(flow.intercept({ type: 'go-home' })).toBe(true)
  expect(state.overlay.type).toBe('editor-exit')
  expect(dispatch).not.toHaveBeenCalled()
  flow.resolve('discard')
  expect(state).toMatchObject({ overlay: { type: 'none' }, currentTrack: null, notice: null })
  expect(state.editor.points).toEqual([])
  expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'go-home' })
  expect(store.save).not.toHaveBeenCalled()
})
