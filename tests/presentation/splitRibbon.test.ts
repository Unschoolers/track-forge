import { expect, it } from 'vitest'
import { splitStage } from '../fixtures/splitStage'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { buildRoadDecorations } from '@/presentation/roadDecorations'

it('paints separate strips with no connector seam and reverses all four direction cues', () => {
  const track = splitStage()
  const geometry = buildTrackGeometry(track)
  const { path, ribbon } = geometry
  const arm = path.splits?.[0]
  if (!arm) throw new Error('Missing branch')
  const quads = buildRoadRibbonQuads(path, ribbon)
  expect(quads).toHaveLength(path.points.length + arm.path.points.length - 2)
  expect(quads[path.points.length - 1]?.from).toMatchObject({ x: path.points[arm.entryIndex]?.x, y: 0 })
  expect(buildRoadRibbonQuads(path, ribbon)).toBe(quads)
  const forward = buildRoadDecorations(geometry, track.points, false)
  const reverse = buildRoadDecorations({ ...geometry, start: { ...geometry.start, reversed: true } }, track.points, false)
  expect(forward).toHaveLength(4)
  for (const [index, mark] of forward.entries()) {
    expect(mark.bounds).toEqual(reverse[index]?.bounds)
    expect(mark.polygons).not.toEqual(reverse[index]?.polygons)
  }
})
