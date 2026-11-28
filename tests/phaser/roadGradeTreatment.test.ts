import { describe, expect, it } from 'vitest'
import { roadGradeShadeAlpha } from '@/presentation/environments/roadGradeTreatment'
import { buildRoadRibbon } from '@/domain/track/trackGeometry'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'

describe('road grade treatment', () => {
  it('carries canonical road-surface grade into each rendered ribbon quad', () => {
    const track = createStarterTrack(asTrackId('grade-treatment'), 1)
    const path = buildRoadPath(track.points, track.terrain)
    const ribbon = buildRoadRibbon(path)
    const quads = buildRoadRibbonQuads(path, ribbon)
    const first = ribbon[0]
    const second = ribbon[1]
    expect(first?.grade).toBe(path.roadSurface.at(0).grade)
    expect(quads[0]?.grade).toBe(first && second ? (first.grade + second.grade) / 2 : undefined)
  })

  it('leaves flat roads unchanged and responds equally to reversed slopes', () => {
    expect(roadGradeShadeAlpha(0)).toBe(0)
    expect(roadGradeShadeAlpha(0.01)).toBe(0)
    expect(roadGradeShadeAlpha(0.06)).toBeGreaterThan(0)
    expect(roadGradeShadeAlpha(0.12)).toBeGreaterThan(roadGradeShadeAlpha(0.06))
    expect(roadGradeShadeAlpha(-0.06)).toBe(roadGradeShadeAlpha(0.06))
    expect(roadGradeShadeAlpha(2)).toBe(0.2)
  })
})
