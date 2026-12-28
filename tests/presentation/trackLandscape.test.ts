import { expect, it } from 'vitest'
import { asTrackId, type Track } from '@/domain/model'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { sceneryForView, trackForView } from '@/presentation/environments/trackLandscape'

const source = OFFICIAL_CIRCUITS[0].track
const geometry = buildTrackGeometry(source)

it('keeps the designed scenery of built-in courses intact', () => {
  expect(trackForView(source, geometry)).toBe(source)
})

it('uses the same cosmetic layer in the editor and race without changing authored indices or save data', () => {
  const authored = { kind: 'grass-log', x: 120, y: 60, rotation: 40 } as const
  const track: Track = { ...source, id: asTrackId('test-draft'), origin: 'local', environmentId: 'grass',
    creator: { id: 'local-owner', name: 'Test' }, scenery: [authored] }
  const original = JSON.stringify(track)
  const editor = sceneryForView(track, track, geometry)
  const rendered = trackForView(track, geometry)
  expect(editor.length).toBeGreaterThan(1)
  expect(editor[0]).toBe(authored)
  expect(rendered.scenery).toEqual(editor)
  expect(rendered.points).toBe(track.points)
  expect(rendered.trees).toBe(track.trees)
  expect(JSON.stringify(track)).toBe(original)
  expect(sceneryForView(track, track, buildTrackGeometry({ ...track, points: [] }))).toBe(track.scenery)
})
