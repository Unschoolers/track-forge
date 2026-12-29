import { describe, expect, it } from 'vitest'
import { createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { zoneBrushForEnvironment } from '@/domain/editor/zoneBrush'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { LEGACY_ZONE_CELLS, type ZoneCell } from '@/domain/track/sceneryZones'
import { encodeTrackZones } from '@/domain/track/sceneryZonesCodec'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { decodeRaceTrack, decodeTrack } from '@/domain/track/trackCodec'
import { splitStage } from '../fixtures/splitStage'
import { requireFixture } from '../fixtures/requireFixture'

const room = { ...requireFixture(decodeTrack(splitStage(), 1)), environmentId: 'kids-room' as const }
const cell: ZoneCell = { x: 0, y: 0, density: 72, kind: 'kids-laundry', seed: 42 }
const paint = [{ x: 0, y: 0, data: 'P'.padEnd(PAINT_SAMPLES, 'A') }]
const kidsRoomAppearance = { texturePaint: paint, sceneryZones: [cell] }

describe('Kids’ Room appearance', () => {
  it('keeps three independent layers through authoring, expansion, reset and undo', () => {
    const state = createEditorState([{ x: -10, y: -10, surface: 'street' }, { x: 22, y: 22, surface: 'street' }],
      [], undefined, undefined, { environmentId: 'kids-room', texturePaint: paint, cityscapeAppearance: { texturePaint: paint } })
    expect(activeTexturePaint(state)).toEqual([])
    expect(zoneBrushForEnvironment(undefined, state.environmentId).kind).toBe(cell.kind)
    const textured = reduceEditor(state, { type: 'set-texture-paint', paint })
    const painted = reduceEditor(textured, { type: 'set-scenery-zones', zones: [cell] })
    expect(painted.kidsRoomAppearance).toEqual(kidsRoomAppearance)
    expect(painted.cityscapeAppearance).toBe(state.cityscapeAppearance)
    expect(painted.sceneryZones).toBe(state.sceneryZones)
    expect(reduceEditor(painted, { type: 'clear' }).kidsRoomAppearance).toEqual({})
    const hidden = reduceEditor(painted, { type: 'set-environment', environmentId: 'grass' })
    expect(activeSceneryZones(hidden)).toEqual([])
    const expanded = reduceEditor(hidden, { type: 'expand', factor: 2 })
    expect(expanded.kidsRoomAppearance?.sceneryZones).toHaveLength(4)
    expect(expanded.kidsRoomAppearance?.texturePaint).toEqual(expanded.texturePaint)
    expect(reduceEditor(expanded, { type: 'undo' }).kidsRoomAppearance).toBe(painted.kidsRoomAppearance)
  })

  it('round-trips large decoration layers, with no replay or legacy changes', () => {
    const cells = Array.from({ length: LEGACY_ZONE_CELLS + 1 }, (_, x) => ({ ...cell, x }))
    const track = { ...room, kidsRoomAppearance: { texturePaint: paint, sceneryZones: cells } }
    const packed = encodeTrackZones(track)
    expect(packed.kidsRoomAppearance?.sceneryZones).toMatchObject({ version: 1 })
    expect(decodeTrack(packed, 1)).toEqual(track)
    expect(courseIdentity(track)).toBe(courseIdentity(room))
    expect(decodeRaceTrack(packed, 1)).toEqual(room)
    expect(encodeTrackZones(room)).toBe(room)
    expect(decodeTrack({ ...room, kidsRoomAppearance: { sceneryZones: [{ ...cell, kind: 'city-park' }] } }, 1))
      .not.toHaveProperty('kidsRoomAppearance')
  })
})
