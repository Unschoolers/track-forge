import { describe, expect, it } from 'vitest'
import { roadGradeLight } from '@/presentation/environments/roadGradeTreatment'
import { geometrySlopeLight, WORLD_LIGHTING } from '@/phaser/rendering/lighting'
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

  const from = { x: 0, y: 0 }
  const to = WORLD_LIGHTING.sunShadowDirection

  it('lights the face toward the sun and darkens the opposite face', () => {
    expect(geometrySlopeLight({ x: 0, y: 0 })).toBe(0)
    expect(geometrySlopeLight({ x: to.x * 0.3, y: to.y * 0.3 })).toBeGreaterThan(0)
    expect(geometrySlopeLight({ x: -to.x * 0.3, y: -to.y * 0.3 })).toBeLessThan(0)
  })

  it.each([false, true])('keeps flat roads neutral and reversed tracks identical (night=%s)', night => {
    expect(roadGradeLight(0, from, to, night).alpha).toBe(0)
    expect(roadGradeLight(0.25, from, to, night)).toEqual(roadGradeLight(-0.25, to, from, night))
    const lit = roadGradeLight(0.25, from, to, night)
    const dark = roadGradeLight(-0.25, from, to, night)
    expect(lit.alpha).toBeGreaterThan(0)
    expect(dark.alpha).toBeGreaterThan(0)
    expect(lit.color).not.toBe(dark.color)
  })

  it('retains slope contrast at night without using daytime exposure', () => {
    for (const grade of [-0.25, 0.25]) {
      const day = roadGradeLight(grade, from, to, false)
      const night = roadGradeLight(grade, from, to, true)
      expect(night.alpha).toBeGreaterThan(0)
      expect(night.alpha).toBeLessThan(day.alpha)
      expect(night.color).not.toBe(day.color)
    }
  })

  it('handles degenerate geometry without adding a tint', () => {
    expect(roadGradeLight(0.2, from, from, false).alpha).toBe(0)
    expect(roadGradeLight(NaN, from, to, true).alpha).toBe(0)
  })
})
