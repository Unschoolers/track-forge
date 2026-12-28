import { describe, expect, it } from 'vitest'
import { editorToolAvailable } from '@/domain/editor/editorGeometry'
import { applyEditorCommand, createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { DEFAULT_ZONE_BRUSH, zoneBrushForEnvironment } from '@/domain/editor/zoneBrush'
import { connectedZoneAt, withZoneDensity } from '@/domain/editor/zoneSelection'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { CITY_ZONE_KINDS, MAX_ZONE_CELLS, ZONE_KINDS, zoneKindsForEnvironment, type ZoneCell } from '@/domain/track/sceneryZones'
import { PAINT_SAMPLES, textureMaterialsForEnvironment } from '@/domain/track/texturePaint'

const meadow: ZoneCell = { x: 0, y: 0, kind: 'forest', seed: 2, density: 80 }
const city: ZoneCell = { x: 0, y: 0, kind: 'city-park', seed: 4, density: 80 }
const meadowPaint = [{ x: 0, y: 0, data: 'R'.padEnd(PAINT_SAMPLES, 'A') }]
const cityPaint = [{ x: 0, y: 0, data: 'h'.padEnd(PAINT_SAMPLES, 'A') }]

describe('environment-aware appearance editing', () => {
  it('exposes theme-specific palettes and normalizes a stale brush without resetting its settings', () => {
    expect(zoneKindsForEnvironment('grass')).toEqual(ZONE_KINDS)
    expect(zoneKindsForEnvironment('cityscape')).toEqual(CITY_ZONE_KINDS)
    expect(textureMaterialsForEnvironment('cityscape').map(item => item.label)).toEqual(['Concrete', 'Brick paving', 'Weathered asphalt'])
    expect(zoneBrushForEnvironment(undefined, 'grass')).toBe(DEFAULT_ZONE_BRUSH)
    const cityBrush = zoneBrushForEnvironment(undefined, 'cityscape')
    expect(zoneBrushForEnvironment(undefined, 'cityscape')).toBe(cityBrush)
    expect(cityBrush.kind).toBe('city-old-town')
    expect(zoneBrushForEnvironment({ ...DEFAULT_ZONE_BRUSH, density: 22, seed: 10 }, 'cityscape')).toEqual({ ...cityBrush, density: 22, seed: 10 })
    const eraser = { ...DEFAULT_ZONE_BRUSH, kind: 'erase' } as const
    expect(zoneBrushForEnvironment(eraser, 'cityscape')).toBe(eraser)
  })

  it('paints independently and retains hidden artwork through environment switch and undo', () => {
    const original = createEditorState([], [], undefined, undefined, { texturePaint: meadowPaint, sceneryZones: [meadow] })
    const switched = reduceEditor(original, { type: 'set-environment', environmentId: 'cityscape' })
    expect(editorToolAvailable('texture', switched)).toBe(true)
    expect(editorToolAvailable('zone', switched)).toBe(true)
    expect(activeSceneryZones(switched)).toEqual([])
    expect(activeTexturePaint(switched)).toEqual([])
    const textured = reduceEditor(switched, { type: 'set-texture-paint', paint: cityPaint })
    const painted = reduceEditor(textured, { type: 'set-scenery-zones', zones: [city] })
    expect(activeSceneryZones(painted)).toEqual([city])
    expect(activeTexturePaint(painted)).toBe(cityPaint)
    expect(painted.sceneryZones).toBe(original.sceneryZones)
    expect(painted.texturePaint).toBe(meadowPaint)
    const restored = reduceEditor(painted, { type: 'set-environment', environmentId: 'grass' })
    expect(activeTexturePaint(restored)).toBe(meadowPaint)
    expect(activeSceneryZones(restored)).toEqual([meadow])
    expect(reduceEditor(restored, { type: 'undo' }).cityscapeAppearance).toBe(painted.cityscapeAppearance)
    const hidden = reduceEditor(restored, { type: 'set-environment', environmentId: 'desert' })
    expect(activeSceneryZones(hidden)).toEqual([])
    expect(activeTexturePaint(hidden)).toEqual([])
    expect(activeSceneryZones(hidden)).toBe(activeSceneryZones(hidden))
    expect(reduceEditor(hidden, { type: 'set-texture-paint', paint: cityPaint })).toBe(hidden)
  })

  it('rejects a palette mismatch but allows authored props on a painted region', () => {
    const initial = createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', cityscapeAppearance: { sceneryZones: [city] } })
    const invalid = applyEditorCommand(initial, { type: 'set-scenery-zones', zones: [meadow] })
    expect(invalid.state).toBe(initial)
    expect(invalid.rejection?.code).toBe('invalid-zones')
    const result = applyEditorCommand(initial, { type: 'add-scenery-prop', prop: { kind: 'city-trash-bin', x: 16, y: 16 } })
    expect(result.rejection).toBeNull()
    expect(result.state.scenery).toEqual([{ kind: 'city-trash-bin', x: 16, y: 16 }])
    expect(result.state.cityscapeAppearance).toBe(initial.cityscapeAppearance)
  })

  it('expands both appearances using one pivot and restores both together on undo', () => {
    const initial = createEditorState([
      { x: -10, y: -10, surface: 'street' }, { x: 22, y: 22, surface: 'street' },
    ], [], undefined, undefined, {
      texturePaint: meadowPaint, sceneryZones: [meadow],
      cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: [city] },
    })
    const result = applyEditorCommand(initial, { type: 'expand', factor: 2 })
    expect(result.rejection).toBeNull()
    const expanded = result.state
    expect(expanded.cityscapeAppearance?.sceneryZones).toEqual(expanded.sceneryZones.map(cell => ({ ...cell, kind: city.kind, seed: city.seed })))
    expect(expanded.cityscapeAppearance?.texturePaint).toEqual(expanded.texturePaint.map(chunk => ({ ...chunk, data: chunk.data.replaceAll('R', 'h') })))
    const undone = reduceEditor(expanded, { type: 'undo' })
    expect(undone.cityscapeAppearance).toBe(initial.cityscapeAppearance)
    expect(undone.texturePaint).toBe(meadowPaint)
    const cleared = reduceEditor(initial, { type: 'clear' })
    expect(cleared.cityscapeAppearance).toEqual({})
    expect(reduceEditor(cleared, { type: 'undo' }).cityscapeAppearance).toBe(initial.cityscapeAppearance)
  })

  it('rejects expansion if a hidden Cityscape region exceeds capacity', () => {
    const initial = createEditorState([
      { x: -10, y: -10, surface: 'street' }, { x: 22, y: 22, surface: 'street' },
    ], [], undefined, undefined, {
      texturePaint: meadowPaint, sceneryZones: [meadow],
      cityscapeAppearance: { sceneryZones: Array.from({ length: MAX_ZONE_CELLS / 4 + 1 }, (_, x) => ({ ...city, x })) },
    })
    const rejected = applyEditorCommand(initial, { type: 'expand', factor: 2 })
    expect(rejected.rejection?.code).toBe('expand-zone-capacity')
    expect(rejected.state).toBe(initial)
  })
})

describe('connected zone density editing', () => {
  const selected = [{ ...city, x: -1 }, { ...city, density: 20 }, { ...city, y: 1 }]
  const otherSeed = { ...city, x: 1, seed: 1 }
  const otherKind: ZoneCell = { ...city, x: -1, y: 1, kind: 'city-old-town' }
  const diagonal = { ...city, x: 1, y: 2 }
  const source = [...selected, otherSeed, otherKind, diagonal]

  it('selects one four-connected same-kind/seed region across mixed densities', () => {
    const selection = connectedZoneAt(source, { x: 0, y: 0 })
    expect(selection).toEqual(selected)
    expect(connectedZoneAt(source, { x: 99, y: 99 })).toEqual([])
    const adjusted = withZoneDensity(source, selection, 55)
    expect(connectedZoneAt(adjusted, { x: 0, y: 0 })).toEqual(selected.map(cell => ({ ...cell, density: 55 })))
    expect(adjusted.slice(3)).toEqual([otherSeed, otherKind, diagonal])
    expect(adjusted[3]).toBe(otherSeed)
    expect(withZoneDensity(adjusted, selection, 55)).toBe(adjusted)
    expect(withZoneDensity(adjusted, selection, 0)).toBe(adjusted)
  })

  it('does not affect a cell repainted after selection', () => {
    const selection = connectedZoneAt(source, { x: 0, y: 0 })
    const repainted = [{ ...city, x: -1, seed: 7 }, ...source.slice(1)]
    const adjusted = withZoneDensity(repainted, selection, 12)
    expect(adjusted[0]).toBe(repainted[0])
    expect(adjusted[1]?.density).toBe(12)
  })
})
