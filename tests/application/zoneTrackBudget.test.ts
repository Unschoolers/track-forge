import { describe, expect, it } from 'vitest'
import { EditorSession } from '@/application/editor/editorSession'
import { trackFileContent } from '@/domain/track/trackFile'
import { createEditorState } from '@/domain/editor/editorState'
import { LEGACY_ZONE_CELLS, type ZoneKind } from '@/domain/track/sceneryZones'
import { MAX_PAINT_CHUNKS, PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { decodeTrack, MAX_TRACK_EXPORT_CHARS } from '@/domain/track/trackCodec'
import { requireFixture } from '../fixtures/requireFixture'
import { zoneLayer } from '../fixtures/sceneryZoneLayers'
import { splitStage } from '../fixtures/splitStage'

const circuit = requireFixture(decodeTrack(splitStage(), 1))
const session = new EditorSession({ save: () => true }, () => 10)

function fragmented(kind: ZoneKind, count = 36_000) {
  return zoneLayer(kind, count).map((cell, i) => ({ ...cell, seed: i % 256 }))
}

describe('large zone edits', () => {
  it('paints past 8192, keeps shared cells and undoes the entire stroke without changing race identity', () => {
    const zones = zoneLayer('forest', LEGACY_ZONE_CELLS + 1)
    const track = { ...circuit, sceneryZones: zones.slice(0, LEGACY_ZONE_CELLS), raceRevision: 9 }
    const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    const edit = session.apply(editor, track, { type: 'set-scenery-zones', zones })
    if (!('editor' in edit) || !edit.track) throw new Error('Expected a larger layer')
    expect(edit.track.raceRevision).toBe(9)
    expect(edit.track.sceneryZones?.[0]).toBe(track.sceneryZones[0])
    expect(edit.track.sceneryZones).toHaveLength(LEGACY_ZONE_CELLS + 1)
    const undo = session.apply(edit.editor, edit.track, { type: 'undo' })
    if (!('editor' in undo)) throw new Error(undo.rejection)
    expect(undo.track?.sceneryZones).toBe(track.sceneryZones)
  })

  it('checks both environments in the actual export and rejects an oversized edit atomically', () => {
    const track = { ...circuit, environmentId: 'grass' as const, cityscapeAppearance: { sceneryZones: fragmented('city-industrial') } }
    const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    const zones = fragmented('dark-forest')
    expect(trackFileContent(track).length).toBeLessThan(MAX_TRACK_EXPORT_CHARS)
    expect(trackFileContent({ ...track, sceneryZones: zones }).length).toBeGreaterThan(MAX_TRACK_EXPORT_CHARS)
    expect(session.apply(editor, track, { type: 'set-scenery-zones', zones })).toEqual({
      rejection: expect.stringContaining('file too large'),
    })
    expect(editor.history).toHaveLength(0)
    expect(editor.sceneryZones).toHaveLength(0)
    const smaller = session.apply(editor, track, { type: 'set-scenery-zones', zones: zoneLayer('forest') })
    expect(smaller).toHaveProperty('track.cityscapeAppearance.sceneryZones', track.cityscapeAppearance.sceneryZones)
  })

  it('checks the file budget when Desert is the only large layer', () => {
    const track = { ...circuit, environmentId: 'desert' as const }
    const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    const zones = fragmented('desert-canyon', 80_000)
    expect(trackFileContent({ ...track, desertAppearance: { sceneryZones: zones } }).length).toBeGreaterThan(MAX_TRACK_EXPORT_CHARS)
    expect(session.apply(editor, track, { type: 'set-scenery-zones', zones })).toEqual({
      rejection: expect.stringContaining('file too large'),
    })
    expect(editor.history).toHaveLength(0)
    expect(editor.desertAppearance).toBeUndefined()
  })

  it('checks the combined budget when every zone layer uses the legacy encoding', () => {
    const paint = Array.from({ length: MAX_PAINT_CHUNKS }, (_, index) => ({
      x: -37_000 + index, y: -37_000, data: 'P'.repeat(PAINT_SAMPLES),
    }))
    const wideCoordinates = (kind: ZoneKind, count: number) => zoneLayer(kind, count).map(cell => ({
      ...cell, x: cell.x - 300_000, y: cell.y - 300_000, density: 100, seed: 255,
    }))
    const track = {
      ...circuit,
      environmentId: 'desert' as const,
      texturePaint: paint,
      sceneryZones: wideCoordinates('dark-forest', LEGACY_ZONE_CELLS),
      cityscapeAppearance: { texturePaint: paint, sceneryZones: wideCoordinates('city-industrial', LEGACY_ZONE_CELLS) },
      desertAppearance: { texturePaint: paint.slice(0, 20), sceneryZones: wideCoordinates('desert-canyon', 6500) },
    }
    const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
    const expandedPaint = paint.slice(0, 48)
    expect(trackFileContent(track).length).toBeLessThan(MAX_TRACK_EXPORT_CHARS)
    expect(trackFileContent({ ...track, desertAppearance: { ...track.desertAppearance, texturePaint: expandedPaint } }).length)
      .toBeGreaterThan(MAX_TRACK_EXPORT_CHARS)
    const edit = session.apply(editor, track, { type: 'set-texture-paint', paint: expandedPaint })
    expect('rejection' in edit ? edit.rejection : undefined).toContain('file too large')
  })
})
