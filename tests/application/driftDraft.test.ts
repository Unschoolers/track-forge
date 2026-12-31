import { expect, it } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { driftPresentation, driftTool, driftLayout } from '@/application/editor/driftDraft'
import { projectEditorCommand } from '@/application/editor/editorCommandProjection'
import { EditorSession } from '@/application/editor/editorSession'
import { circuit, driftTrack } from '@/domain/race/driftLayouts'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { driftEditorState, savedDrift } from '../fixtures/driftEditor'
import { requireFixture } from '../fixtures/requireFixture'

const texturePaint = [{ x: 0, y: 2, data: 'B'.repeat(PAINT_SAMPLES) }]
const sceneryZones = [{ x: 2, y: 3, kind: 'city-park', density: 43, seed: 12 }] as const

const session = new EditorSession({ save: () => true }, () => 100)
function send(state: AppSnapshot, ...commands: Extract<AppCommand, { type: 'editor' }>[]) {
  let current = state
  for (const { command } of commands) {
    const change = projectEditorCommand(current, session, command)
    if (change) current = driftPresentation({ ...current, ...change }, current)
  }
  return current
}

it('edits and undoes Drift rules with the road and rejects out-of-range settings', () => {
  const blank = driftEditorState()
  const rules = (seconds: number, laps: number) => send(blank, { type: 'editor', command: { type: 'set-drift-rules', seconds, laps } })
  expect(rules(301, 1)).toBe(blank)
  expect(rules(60, 11)).toBe(blank)
  const edited = rules(30, 1)
  expect(edited.currentTrack?.drift).toEqual({ seconds: 30, laps: 1 })
  expect(session.isDirty(edited.currentTrack, savedDrift())).toBe(true)
  expect(send(edited, { type: 'editor', command: { type: 'undo' } }).currentTrack?.drift).toEqual(blank.currentTrack?.drift)
})

it('keeps paint and zones through environment changes, reset, undo and Play', () => {
  const blank = driftEditorState()
  const city = send(blank, { type: 'editor', command: { type: 'set-texture-paint', paint: texturePaint } },
    { type: 'editor', command: { type: 'set-scenery-zones', zones: sceneryZones } })
  expect(session.isDirty(city.currentTrack, savedDrift())).toBe(true)
  const themed = send(city,
    { type: 'editor', command: { type: 'set-environment', environmentId: 'kids-room' } })
  expect(activeSceneryZones(themed.editor)).toEqual([])
  expect(activeTexturePaint(themed.editor)).toEqual([])
  const reset = send(themed, { type: 'editor', command: { type: 'clear' } })
  expect(reset.editor.points).toHaveLength(0)
  const restored = send(reset, { type: 'editor', command: { type: 'undo' } },
    { type: 'editor', command: { type: 'set-environment', environmentId: 'cityscape' } })
  const layout = driftLayout(restored, requireFixture(restored.driftEditor))
  const playable = driftTrack(layout)
  expect(activeSceneryZones(playable)).toEqual(sceneryZones)
  expect(activeTexturePaint(playable)).toEqual(texturePaint)
  expect(playable.points).toEqual(driftTrack(circuit).points)
  const expanded = send(restored, { type: 'editor', command: { type: 'expand', factor: 2 } })
  expect(activeSceneryZones(expanded.editor)).toHaveLength(4)
  const reverted = send(expanded, { type: 'editor', command: { type: 'undo' } })
  expect(activeSceneryZones(reverted.editor)).toEqual(sceneryZones)
  expect(activeTexturePaint(reverted.editor)).toEqual(texturePaint)
})

it('rejects gameplay tools and direct gameplay edits while accepting decorative placement', () => {
  const initial = driftEditorState()
  for (const tool of ['split', 'terrain', 'structure', 'paint', 'decorate', 'start', 'checkpoint'] as const) {
    expect(driftTool(tool)).toBe(false)
  }
  const unchanged = send(initial, { type: 'editor', command: { type: 'paint-point', index: 0, surface: 'ice' } },
    { type: 'editor', command: { type: 'set-track-start', ratio: 0.5 } },
    { type: 'editor', command: { type: 'paint-terrain', cells: [{ column: 1, row: 1 }], kind: 'water' } })
  expect(unchanged).toBe(initial)
  const tree = { x: -200, y: -100 }
  const placed = send(initial, { type: 'editor', command: { type: 'add-tree', tree } })
  expect(placed.currentTrack?.trees).toEqual([tree])
  expect(session.isDirty(placed.currentTrack, savedDrift())).toBe(true)
  const undone = send(placed, { type: 'editor', command: { type: 'undo' } })
  expect(session.isDirty(undone.currentTrack, savedDrift())).toBe(false)
})
