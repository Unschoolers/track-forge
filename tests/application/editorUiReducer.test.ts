import { describe, expect, it } from 'vitest'
import type { AppSnapshot, EditorUiState } from '@/application/appState'
import { normalizeEditorPresentation } from '@/application/editor/editorCommandProjection'
import { reduceEditorUi } from '@/application/editor/editorUiReducer'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { splitStage } from '../fixtures/splitStage'

const initial: EditorUiState = {
  tool: 'select', surface: 'street', structure: 'surface',
  terrainBrush: { mode: 'raise', radius: 48 },
  grid: true, cameraRequest: null,
  selectedCrossing: null, selectedPoint: null,
}

const edit = (
  state: EditorUiState, command: Parameters<typeof reduceEditorUi>[1],
) => reduceEditorUi(state, command, 'grass')

const editorSnapshot = (editorUi: EditorUiState, environmentId: TrackEnvironmentId = 'grass'): AppSnapshot => ({
  mode: 'editor', paused: false, overlay: { type: 'none' }, tracks: [], currentTrack: splitStage(),
  editor: createEditorState([], [], undefined, undefined, { environmentId }), editorUi,
  preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  scoresByTrack: {}, notice: null,
})

describe('editor chrome transitions', () => {
  it('keeps point and crossing selections mutually exclusive and clears both on tool switch', () => {
    const point = edit(initial, { type: 'select-editor-point', index: 7 })
    expect(point).toMatchObject({ selectedPoint: 7, selectedCrossing: null })
    const crossing = edit(point, { type: 'select-editor-crossing', key: 'bridge-1' })
    expect(crossing).toMatchObject({ selectedPoint: null, selectedCrossing: 'bridge-1' })
    expect(edit(crossing, { type: 'set-editor-tool', tool: 'select' })).toEqual(crossing)
    expect(edit(crossing, { type: 'set-editor-tool', tool: 'draw' }))
      .toMatchObject({ tool: 'draw', selectedPoint: null, selectedCrossing: null })
    expect(point).toMatchObject({ selectedPoint: 7, selectedCrossing: null })
  })

  it('preserves an existing point when deselecting crossings and vice versa', () => {
    const point = edit(initial, { type: 'select-editor-point', index: 3 })
    expect(edit(point, { type: 'select-editor-crossing', key: null }).selectedPoint).toBe(3)
    const crossing = edit(initial, { type: 'select-editor-crossing', key: 'ramp' })
    expect(edit(crossing, { type: 'select-editor-point', index: null }).selectedCrossing).toBe('ramp')
  })

  it('updates a terrain brush property without clobbering its partner and increments camera sequence', () => {
    const painted = edit(initial, { type: 'set-editor-terrain-mode', mode: 'water' })
    expect(painted.terrainBrush).toEqual({ mode: 'water', radius: 48 })
    const resized = edit(painted, { type: 'set-editor-terrain-radius', radius: 160 })
    expect(resized.terrainBrush).toEqual({ mode: 'water', radius: 160 })
    const first = edit(resized, { type: 'request-editor-camera', action: 'fit' })
    const second = edit(first, { type: 'request-editor-camera', action: 'zoom-out' })
    expect(first.cameraRequest).toEqual({ sequence: 1, action: 'fit' })
    expect(second.cameraRequest).toEqual({ sequence: 2, action: 'zoom-out' })
    expect(edit(initial, { type: 'toggle-editor-grid' }).grid).toBe(false)
    const paintTool = edit(initial, { type: 'set-editor-tool', tool: 'paint' })
    expect(edit(paintTool, { type: 'set-editor-surface', surface: 'mixed' })).toMatchObject({ tool: 'paint', surface: 'mixed' })
  })

  it.each(['grass', 'cityscape', 'desert', 'kids-room'] as const)('keeps the texture tool and its own brush when switching to %s', environmentId => {
    const brush = { material: 2, radius: 112, opacity: .65 } as const
    const active = edit(initial, { type: 'set-editor-tool', tool: 'texture' })
    const state = edit(active, { type: 'set-editor-texture', brush })
    expect(state).toEqual({ ...active, textureBrush: brush })
    const before = editorSnapshot(state, environmentId === 'grass' ? 'kids-room' : 'grass')
    const next = normalizeEditorPresentation(before, {
      ...before, editor: { ...before.editor, environmentId },
    })
    expect(next.editorUi).toEqual(state)
  })

  it('disables the texture tool when opening a read-only track', () => {
    const before = editorSnapshot(edit(initial, { type: 'set-editor-tool', tool: 'texture' }))
    const preview = { ...before, currentTrack: { ...splitStage(), origin: 'imported' as const } }
    expect(normalizeEditorPresentation(before, preview).editorUi.tool).toBe('pan')
  })

  it('keeps the decoration independent from the construction and surface brushes', () => {
    const state = edit(initial, { type: 'set-editor-tool', tool: 'decorate' })
    const selected = edit(state, { type: 'set-editor-decoration', decoration: 'cones-right' })
    expect(selected).toEqual({ ...state, decoration: 'cones-right' })
    expect(edit(selected, { type: 'set-editor-tool', tool: 'paint' }).decoration).toBe('cones-right')
  })

  it('preserves terrain and road selection when changing surface, structure or scenery', () => {
    const surface = edit(initial, { type: 'set-editor-surface', surface: 'dirt' })
    const bridge = edit(surface, { type: 'set-editor-structure', structure: 'overpass' })
    expect(bridge).toMatchObject({ surface: 'dirt', structure: 'overpass', grid: true })
    const invalid = reduceEditorUi(bridge, { type: 'set-editor-scenery', choice: 'desert-cactus' }, 'cityscape')
    expect(invalid.sceneryChoice).toBe('tree')
    const erase = reduceEditorUi(invalid, { type: 'set-editor-scenery', choice: 'erase-scenery' }, 'cityscape')
    expect(erase.sceneryChoice).toBe('erase-scenery')
  })

  it('pins an appearance only for a valid placeable family and resets it on family or erase selection', () => {
    const selected: EditorUiState = { ...initial, tool: 'tree', selectedScenery: { type: 'tree', index: 0 } }
    const pinned = edit(selected, { type: 'set-editor-scenery', choice: 'grass-shrub', variant: 3 })
    expect(pinned).toMatchObject({ sceneryChoice: 'grass-shrub', sceneryVariant: 3, selectedScenery: null })
    expect(edit(pinned, { type: 'set-editor-scenery', choice: 'grass-shrub' })).not.toHaveProperty('sceneryVariant')
    expect(edit(pinned, { type: 'set-editor-scenery', choice: 'tree' })).not.toHaveProperty('sceneryVariant')
    const erase = edit(pinned, { type: 'set-editor-scenery', choice: 'erase-scenery', variant: 4 })
    expect(erase.sceneryChoice).toBe('erase-scenery')
    expect(erase).not.toHaveProperty('sceneryVariant')
    const unavailable = edit(pinned, { type: 'set-editor-scenery', choice: 'desert-cactus', variant: 2 })
    expect(unavailable.sceneryChoice).toBe('tree')
    expect(unavailable).not.toHaveProperty('sceneryVariant')
  })

  it('resets a pinned tree appearance on environment changes even when Tree remains available', () => {
    const before = editorSnapshot({ ...initial, tool: 'tree', sceneryChoice: 'tree', sceneryVariant: 2 })
    expect(normalizeEditorPresentation(before, before).editorUi.sceneryVariant).toBe(2)
    const switched = normalizeEditorPresentation(before, {
      ...before, editor: createEditorState([], [], undefined, undefined, { environmentId: 'desert' }),
    })
    expect(switched.editorUi.sceneryChoice).toBe('tree')
    expect(switched.editorUi).not.toHaveProperty('sceneryVariant')
  })

  it('starts copy mode from a selection and restores the pinned brush on Done', () => {
    const selected: EditorUiState = {
      ...initial, tool: 'tree', sceneryChoice: 'grass-shrub', sceneryVariant: 2, selectedScenery: { type: 'tree', index: 0 },
    }
    const tree = { x: 100, y: 120, season: 'autumn', variant: 3 } as const
    const copying = edit(selected, { type: 'set-editor-scenery-copy', copy: tree })
    expect(copying).toEqual({ ...selected, selectedScenery: null, sceneryCopy: tree })
    const done = edit(copying, { type: 'set-editor-scenery-copy', copy: null })
    expect(done).toEqual({ ...selected, selectedScenery: null })
  })

  it.each([
    { type: 'set-editor-tool', tool: 'pan' },
    { type: 'set-editor-scenery', choice: 'erase-scenery' },
    { type: 'select-editor-scenery', target: { type: 'prop', index: 0 } },
  ] as const)('exits copy mode on $type', command => {
    const copying: EditorUiState = { ...initial, tool: 'tree', sceneryCopy: { x: 100, y: 120, variant: 3 } }
    expect(edit(copying, command)).not.toHaveProperty('sceneryCopy')
  })

  it('clears copy mode when changing the track, environment or editor mode', () => {
    const before = editorSnapshot({ ...initial, tool: 'tree', sceneryCopy: { x: 100, y: 120, variant: 3 } })
    expect(normalizeEditorPresentation(before, before)).toBe(before)
    const otherTrack = { ...splitStage(), id: asTrackId('other-track') }
    const desert = createEditorState([], [], undefined, undefined, { environmentId: 'desert' })
    expect(normalizeEditorPresentation(before, { ...before, currentTrack: otherTrack }).editorUi).not.toHaveProperty('sceneryCopy')
    expect(normalizeEditorPresentation(before, { ...before, editor: desert }).editorUi).not.toHaveProperty('sceneryCopy')
    expect(normalizeEditorPresentation(before, { ...before, mode: 'home' }).editorUi).not.toHaveProperty('sceneryCopy')
  })
})
