// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { asTrackId, type Track } from '@/domain/model'
import type { EditorState } from '@/domain/editor/editorState'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createEditorStatus } from '@/ui/editor/editorFrameControls'
import { applyEditorCameraAction } from '@/phaser/camera/editorCamera'

const currentTrack: Track = {
  id: asTrackId('issue-navigation'), name: 'Creek', version: 8, lighting: 'day',
  routeKind: 'point-to-point', trees: [], terrain: EMPTY_TERRAIN, createdAt: 1, updatedAt: 1,
  points: [
    { x: 0, y: 0, surface: 'street' },
    { x: 220, y: 0, surface: 'street', structure: 'jump' },
    { x: 260, y: 0, surface: 'street' },
    { x: 1400, y: 0, surface: 'street' },
  ],
}
const editor: EditorState = {
  ...currentTrack, environmentId: 'grass', routeKind: 'point-to-point', scenery: [], splits: [],
  recoveryCheckpoints: [], autoCheckpoints: false, history: [], future: [], gestureStart: null, gestureChanged: false,
}

it('locates the short ramp, cycles to a global issue and clears after a draft edit', () => {
  const camera = vi.fn()
  const state = { currentTrack, editor, notice: null }
  const panel = createEditorStatus(state, buildTrackGeometry(editor), camera)
  expect(panel.textContent).toContain('Issue 1 of 2')
  panel.querySelector<HTMLButtonElement>('[data-action="show-track-issue"]')?.click()
  expect(camera).toHaveBeenCalledWith({ issueIndex: 0, position: expect.objectContaining({ y: 0 }) })
  panel.querySelector<HTMLButtonElement>('[data-action="next-track-issue"]')?.click()
  expect(camera).toHaveBeenLastCalledWith({ issueIndex: 1 })
  const fixed = { ...editor, recoveryCheckpoints: [0.7], points: editor.points.map((p, i) => i === 2 ? { ...p, x: 400 } : p) }
  const ready = createEditorStatus({ ...state, editor: fixed }, buildTrackGeometry(fixed), camera)
  expect(ready.textContent).toBe('Track ready')
})

it('centers a marked issue and preserves the view for track-wide problems', () => {
  const viewport = { width: 400, height: 720 }
  const camera = { x: 0, y: 0, zoom: 0.2 }
  const position = { x: 345, y: 120 }
  expect(applyEditorCameraAction(camera, { issueIndex: 1, position }, [], viewport)).toMatchObject(position)
  expect(applyEditorCameraAction(camera, { issueIndex: 2 }, [], viewport)).toBe(camera)
})

it('preserves explicit notices alongside draft issues and keeps shared originals read-only', () => {
  const state = { currentTrack, editor, notice: 'Close the circuit' }
  const geometry = buildTrackGeometry(editor)
  const panel = createEditorStatus(state, geometry, vi.fn())
  expect(panel.querySelector('[role="status"]')?.textContent).toBe(state.notice)
  expect(panel.querySelector('[data-action="next-track-issue"]')).not.toBeNull()
  const shared = createEditorStatus({ ...state, currentTrack: { ...currentTrack, origin: 'imported' } }, geometry, vi.fn())
  expect(shared.textContent).toContain('read-only')
})
