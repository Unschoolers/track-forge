import { expect, it } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { beginDriftDraft, changeDriftDraft, driftDirty, driftLayout } from '@/application/editor/driftDraft'
import { circuit, driftTrack } from '@/domain/race/driftLayouts'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { menuState } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const texturePaint = [{ x: 0, y: 2, data: 'B'.repeat(PAINT_SAMPLES) }]
const sceneryZones = [{ x: 2, y: 3, kind: 'city-park', density: 43, seed: 12 }] as const

function send(state: AppSnapshot, ...commands: AppCommand[]) {
  return commands.reduce((current, command) => changeDriftDraft(current, requireFixture(current.driftEditor), command), state)
}

it('keeps paint and zones through environment changes, reset, undo and Play', () => {
  const blank = beginDriftDraft(menuState(), 'edit', circuit)
  const city = send(blank, { type: 'editor', command: { type: 'set-texture-paint', paint: texturePaint } },
    { type: 'editor', command: { type: 'set-scenery-zones', zones: sceneryZones } })
  expect(driftDirty(city, requireFixture(city.driftEditor))).toBe(true)
  const themed = send(city, { type: 'open-editor-menu' },
    { type: 'editor', command: { type: 'set-environment', environmentId: 'kids-room' } }, { type: 'close-overlay' })
  expect(activeSceneryZones(themed.editor)).toEqual([])
  expect(activeTexturePaint(themed.editor)).toEqual([])
  const reset = send(themed, { type: 'reset-drift' })
  expect(driftDirty(reset, requireFixture(reset.driftEditor))).toBe(false)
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
  const initial = beginDriftDraft(menuState(), 'home', circuit)
  for (const tool of ['split', 'terrain', 'structure', 'paint', 'decorate', 'start', 'checkpoint'] as const) {
    expect(send(initial, { type: 'set-editor-tool', tool })).toBe(initial)
  }
  const unchanged = send(initial, { type: 'editor', command: { type: 'paint-point', index: 0, surface: 'ice' } },
    { type: 'editor', command: { type: 'set-track-start', ratio: 0.5 } },
    { type: 'editor', command: { type: 'paint-terrain', cells: [{ column: 1, row: 1 }], kind: 'water' } })
  expect(unchanged).toBe(initial)
  const tree = { x: -200, y: -100 }
  const placed = send(initial, { type: 'set-editor-tool', tool: 'tree' }, { type: 'editor', command: { type: 'add-tree', tree } })
  expect(placed.currentTrack?.trees).toEqual([tree])
  expect(driftDirty(placed, requireFixture(placed.driftEditor))).toBe(true)
  const undone = send(placed, { type: 'editor', command: { type: 'undo' } })
  expect(driftDirty(undone, requireFixture(undone.driftEditor))).toBe(false)
})
