import { describe, expect, it } from 'vitest'
import { roadGradeLight } from '@/presentation/environments/roadGradeTreatment'
import { geometrySlopeLight, WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { buildRoadRibbon, buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { ridgeRun } from '../fixtures/ridgeRun'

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

  it('lights both ascents and both descents with neutral terraces between them', () => {
    const { path, ribbon } = buildTrackGeometry(ridgeRun())
    const faces: number[] = []
    for (const { grade, from, to } of buildRoadRibbonQuads(path, ribbon)) {
      if (from.y !== 0 || from.x < -440 || to.x > 550) continue
      const tint = roadGradeLight(grade, from, to, false)
      const face = tint.alpha === 0 ? 0 : Math.sign(grade)
      if (face !== faces.at(-1)) faces.push(face)
      expect(roadGradeLight(-grade, to, from, false)).toEqual(tint)
    }
    expect(faces).toEqual([0, 1, 0, 1, 0, -1, 0, -1, 0])
  })

  it.each([false, true])('brightens elevated flats with height and returns to neutral at the foot (night=%s)', night => {
    const { path, ribbon } = buildTrackGeometry(ridgeRun())
    const heights: number[] = []
    const intensity = new Map<number, number>()
    for (const { grade, from, to, terrainHeight = 0 } of buildRoadRibbonQuads(path, ribbon)) {
      if (from.y !== 0 || from.x < -440 || to.x > 550 || grade !== 0) continue
      const light = roadGradeLight(grade, from, to, night, terrainHeight)
      if (heights.at(-1) !== terrainHeight) heights.push(terrainHeight)
      expect(roadGradeLight(-grade, to, from, night, terrainHeight)).toEqual(light)
      intensity.set(terrainHeight, light.alpha)
    }
    expect(heights).toEqual([0, 24, 48, 24, 0])
    expect(intensity.get(0)).toBe(0)
    expect(intensity.get(24)).toBeGreaterThan(0)
    expect(intensity.get(48)).toBeGreaterThan(intensity.get(24) ?? 0)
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
