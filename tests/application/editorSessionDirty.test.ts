import { describe, expect, it, vi } from 'vitest'
import { EditorSession } from '@/application/editor/editorSession'
import { normalizeEditorPresentation, projectEditorCommand, projectSceneryRotation } from '@/application/editor/editorCommandProjection'
import type { AppSnapshot, EditorUiState } from '@/application/appState'
import { asTrackId, type Track } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { PAINT_GRID } from '@/domain/track/texturePaint'
import { createEditorState, type EditorCommand } from '@/domain/editor/editorState'
import { splitStage } from '../fixtures/splitStage'

const editor = new EditorSession({ save: () => true }, () => 500)
const stored = createStarterTrack(asTrackId('draft-persistence'), 100)

describe('editor draft dirty state', () => {
  it('treats a splitter as a race edit and becomes clean again on undo', () => {
    const { splits, ...track } = splitStage()
    const split = splits?.[0]
    if (!split) throw new Error('Missing fixture split')
    const saved: Track = {
      ...track,
      creatorChallenge: { car: 'red', laps: 1, time: 1, frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
      ] },
      raceRevision: 42,
    }
    const draft = revisionFixture().open(saved)
    const edited = draft.apply({ type: 'add-split', split })
    expect(edited.splits).toEqual([split])
    expect(edited.raceRevision).toBeGreaterThan(42)
    expect(edited.creatorChallenge).toBeUndefined()
    expect(editor.isDirty(edited, saved)).toBe(true)
    const undone = draft.apply({ type: 'undo' })
    expect(undone.splits).toBeUndefined()
    expect(editor.isDirty(undone, saved)).toBe(false)
  })

  it('clears an imported creator replay when its race geometry changes', () => {
    const challenged: Track = { ...stored, creatorChallenge: { car: 'red', laps: 1, time: 1, frames: [
      { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
    ] } }
    const draft = createEditorState(challenged.points, challenged.trees, challenged.start,
      challenged.terrain, challenged)
    const editorUi: EditorUiState = {
      tool: 'draw', surface: 'street', structure: 'overpass',
      terrainBrush: { mode: 'raise', radius: 48 }, grid: false,
      cameraRequest: null, selectedCrossing: null, selectedPoint: null,
    }
    const state = { editor: draft, currentTrack: challenged, tracks: [challenged], editorUi }
    const changed = projectEditorCommand(state, editor, { type: 'set-route-kind', routeKind: 'point-to-point' })
    expect(changed?.currentTrack?.routeKind).toBe('point-to-point')
    expect(changed?.currentTrack).not.toHaveProperty('creatorChallenge')
    expect(changed?.tracks).toEqual([changed?.currentTrack])
    expect(changed?.editor?.routeKind).toBe('point-to-point')
    expect(changed?.notice).toBeNull()
    expect(state.currentTrack.creatorChallenge).toEqual(challenged.creatorChallenge)
    expect(state.editor).toBe(draft)
  })

  it('treats a draft without a persisted baseline as unsaved, rather than silently losing it on exit', () => {
    expect(editor.isDirty(stored, undefined)).toBe(true)
    expect(editor.isDirty(null, undefined)).toBe(false)
  })

  it('compares persisted content rather than timestamps, including after normalized saves', () => {
    let persisted: Track | undefined
    const store = { save: vi.fn((track: Track) => {
      persisted = decodeTrack(track, 500)
      return persisted !== undefined
    }) }
    const session = new EditorSession(store, () => 500)
    const draft: Track = {
      ...stored,
      points: [...stored.points, { id: 'new-point', x: 40, y: 90, surface: 'street' }],
      scenery: [{ x: 10, y: 15, kind: 'grass-boulder' }],
    }

    expect(session.isDirty(stored, stored)).toBe(false)
    expect(session.isDirty({ ...stored, updatedAt: 500 }, stored)).toBe(false)
    expect(session.isDirty({ ...stored, name: 'Unsaved change', updatedAt: 500 }, stored)).toBe(true)
    expect(session.isDirty(draft, stored)).toBe(true)
    expect(session.save(draft)).toBe(true)
    expect(persisted?.points.at(-1)).toHaveProperty('structure', 'surface')
    expect(session.isDirty(draft, persisted)).toBe(false)
    expect(session.isDirty({ ...draft, name: 'Changed again' }, persisted)).toBe(true)
  })
})

/** The session owns edit-to-track projection and gesture revision bookkeeping. */
function revisionFixture() {
  const persisted = new Map<string, Track>()
  const session = new EditorSession({
    save: track => { persisted.set(track.id, track); return true },
  }, () => 500)
  function open(initial: Track) {
    let track = initial
    let editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    return {
      apply(command: EditorCommand) {
        const result = session.apply(editor, track, command)
        if ('rejection' in result) throw new Error(result.rejection)
        editor = result.editor
        track = result.track ?? track
        return track
      },
      save: () => session.save(track),
    }
  }
  return { persisted, open }
}

describe('editor gesture race revision', () => {
  it.each(['cancel-gesture', 'undo'] as const)('restores the starting revision and persists it after %s', finish => {
    const original = createStarterTrack(asTrackId('gesture'), 1)
    const { open, persisted } = revisionFixture()
    const draft = open(original)
    const start = draft.apply({ type: 'set-environment', environmentId: 'desert' })
    if (start.raceRevision === undefined) throw new Error('Missing starting race revision')
    draft.apply({ type: 'begin-gesture' })
    const moved = draft.apply({ type: 'move-point', index: 0, point: { x: 123, y: 456 } })
    expect(moved.raceRevision).toBeGreaterThan(start.raceRevision)
    expect(draft.apply({ type: finish }).raceRevision).toBe(start.raceRevision)
    expect(draft.save()).toBe(true)
    expect(persisted.get(original.id)).toMatchObject({
      points: start.points, environmentId: 'desert', raceRevision: start.raceRevision,
    })
  })

  it.each(['tree', 'prop'] as const)('saves a %s appearance without invalidating the creator ghost', type => {
    const original: Track = {
      ...stored, trees: [{ x: 0, y: 0 }], scenery: [{ kind: 'grass-log', x: 30, y: 25 }],
      recoveryCheckpoints: [0.5], raceRevision: 42,
      creatorChallenge: { car: 'red', laps: 1, time: 1, frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
      ] },
    }
    const { open, persisted } = revisionFixture()
    const draft = open(original)
    const changed = draft.apply({ type: 'transform-scenery', target: { type, index: 0 }, transform: { variant: 3 } })
    expect(editor.isDirty(changed, original)).toBe(true)
    expect(changed.creatorChallenge).toBe(original.creatorChallenge)
    expect(editor.isDirty(draft.apply({ type: 'undo' }), original)).toBe(false)
    expect(draft.apply({ type: 'redo' }).raceRevision).toBe(42)
    expect(draft.save()).toBe(true)
    expect(persisted.get(original.id)?.[type === 'tree' ? 'trees' : 'scenery']?.[0]?.variant).toBe(3)
    const moved = draft.apply({ type: type === 'tree' ? 'move-tree' : 'move-scenery-prop', index: 0, position: { x: 150, y: 150 } })
    expect(moved.raceRevision).toBeGreaterThan(42)
    expect(moved.creatorChallenge).toBeUndefined()
  })

  it('saves a facing-only edit and preserves the original race revision and creator ghost', () => {
    const original: Track = {
      ...stored, environmentId: 'cityscape', scenery: [{ kind: 'city-house', x: 30, y: 25, facing: 'south' }],
      recoveryCheckpoints: [0.5], raceRevision: 42,
      creatorChallenge: { car: 'red', laps: 1, time: 1, frames: [
        { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
        { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
      ] },
    }
    const { open, persisted } = revisionFixture()
    const draft = open(original)
    const faced = draft.apply({ type: 'transform-scenery', target: { type: 'prop', index: 0 }, transform: { facing: 'east' } })
    expect(editor.isDirty(faced, original)).toBe(true)
    expect(faced.creatorChallenge).toBe(original.creatorChallenge)
    expect(faced.raceRevision).toBe(42)
    expect(editor.isDirty(draft.apply({ type: 'undo' }), original)).toBe(false)
    expect(draft.apply({ type: 'redo' }).raceRevision).toBe(42)
    expect(draft.save()).toBe(true)
    const reopened = decodeTrack(persisted.get(original.id), 500)
    expect(reopened?.scenery).toEqual([{ kind: 'city-house', x: 30, y: 25, facing: 'east' }])
    expect(editor.isDirty(faced, reopened)).toBe(false)
  })

  it('preserves the race revision and creator replay through decoration edits, undo and redo', () => {
    const original: Track = { ...stored, raceRevision: 42, creatorChallenge: { car: 'red', laps: 1, time: 1, frames: [
      { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 1, x: 1, y: 1, angle: 0, z: 0, structureRunId: null },
    ] } }
    const draft = revisionFixture().open(original)
    const painted = draft.apply({ type: 'paint-section-decoration', indices: [1], decoration: 'cones-left' })
    expect(painted.points[1]?.decoration).toBe('cones-left')
    expect(painted.raceRevision).toBe(42)
    expect(painted.creatorChallenge).toBe(original.creatorChallenge)
    expect(draft.apply({ type: 'undo' })).toMatchObject({ points: stored.points, raceRevision: 42 })
    expect(draft.apply({ type: 'redo' })).toMatchObject({ points: painted.points, raceRevision: 42 })
    const dirt = draft.apply({ type: 'paint-point', index: 1, surface: 'dirt' })
    expect(dirt.raceRevision).toBeGreaterThan(42)
    expect(dirt.creatorChallenge).toBeUndefined()
  })

  it('commits a texture stroke as one undo item and keeps the creator replay when erasing paint', () => {
    const original: Track = { ...stored, raceRevision: 42, creatorChallenge: { car: 'red', laps: 1, time: 1, frames: [
      { t: 0, x: 0, y: 0, angle: 0, z: 0, structureRunId: null },
      { t: 1, x: 1, y: 0, angle: 0, z: 0, structureRunId: null },
    ] } }
    const { open, persisted } = revisionFixture()
    const draft = open(original)
    const data = 'B'.padEnd(PAINT_GRID ** 2, 'A')
    const paint = [{ x: 0, y: 1, data }, { x: 1, y: 1, data }]
    const painted = draft.apply({ type: 'set-texture-paint', paint })
    expect(painted.texturePaint).toEqual(paint)
    expect(painted.creatorChallenge).toBe(original.creatorChallenge)
    expect(painted.raceRevision).toBe(42)
    expect(editor.isDirty(painted, original)).toBe(true)
    expect(draft.apply({ type: 'set-texture-paint', paint: paint.map(chunk => ({ ...chunk })) })).toBe(painted)
    expect(editor.isDirty(draft.apply({ type: 'undo' }), original)).toBe(false)
    expect(draft.apply({ type: 'redo' }).texturePaint).toEqual(paint)
    expect(draft.save()).toBe(true)
    expect(decodeTrack(persisted.get(original.id), 500)?.texturePaint).toEqual(paint)
    const erased = draft.apply({ type: 'set-texture-paint', paint: [] })
    expect(erased).not.toHaveProperty('texturePaint')
    expect(erased.creatorChallenge).toBe(original.creatorChallenge)
    expect(erased.raceRevision).toBe(42)
  })

  it('keeps committed revisions independent across tracks', () => {
    const first = createStarterTrack(asTrackId('gesture-first'), 1)
    const second = createStarterTrack(asTrackId('gesture-second'), 7)
    const { open, persisted } = revisionFixture()
    const draft = open(first)
    draft.apply({ type: 'begin-gesture' })
    draft.apply({ type: 'move-point', index: 0, point: { x: 10, y: 20 } })
    const committed = draft.apply({ type: 'end-gesture' }).raceRevision
    expect(committed).toBeGreaterThan(first.raceRevision ?? first.updatedAt)
    expect(draft.save()).toBe(true)
    const next = open(second)
    next.apply({ type: 'begin-gesture' })
    next.apply({ type: 'move-point', index: 0, point: { x: 10, y: 20 } })
    next.apply({ type: 'cancel-gesture' })
    expect(next.save()).toBe(true)
    expect(persisted.get(second.id)?.raceRevision).toBe(second.raceRevision ?? second.updatedAt)
    expect(persisted.get(first.id)?.raceRevision).toBe(committed)
  })
})

describe('editor scenery preview', () => {
  it('keeps rotation previews out of the draft and history until a single commit', () => {
    const track = { ...stored, trees: [{ x: 4, y: 5 }] }
    const save = vi.fn(() => true)
    const session = new EditorSession({ save }, () => 500)
    const target = { type: 'tree' as const, index: 0 }
    const before: AppSnapshot = {
      mode: 'editor', paused: false, overlay: { type: 'none' },
      tracks: [track], currentTrack: track,
      editor: createEditorState(track.points, track.trees, track.start, track.terrain, track),
      editorUi: {
        tool: 'tree', surface: 'street', structure: 'overpass',
        terrainBrush: { mode: 'raise', radius: 48 }, grid: false,
        cameraRequest: null, selectedCrossing: null, selectedPoint: null, selectedScenery: target,
      },
      preferences: { car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
      scoresByTrack: {}, notice: null,
    }
    let state = before
    function preview(rotation: number | null) {
      const patch = projectSceneryRotation(state, { type: 'preview-scenery-rotation', target, rotation })
      if (patch) state = { ...state, ...patch }
    }
    function edit(command: EditorCommand) {
      const patch = projectEditorCommand(state, session, command)
      if (!patch) throw new Error('Expected an editor change')
      state = normalizeEditorPresentation(state, { ...state, ...patch })
    }

    preview(45)
    preview(90)
    expect(state.sceneryRotationPreview).toEqual({ target, rotation: 90 })
    expect(state.editor).toBe(before.editor)
    expect(state.currentTrack).toBe(before.currentTrack)
    preview(null)
    expect(state.sceneryRotationPreview).toBeNull()
    preview(135)
    edit({ type: 'transform-scenery', target, transform: { rotation: 135 } })
    expect(state.sceneryRotationPreview).toBeNull()
    expect(state.editor.trees[0]?.rotation).toBe(135)
    expect(state.editor.history).toHaveLength(before.editor.history.length + 1)
    edit({ type: 'undo' })
    expect(state.editor.trees).toEqual(before.editor.trees)
    preview(45)
    expect(state.sceneryRotationPreview).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })
})
