import { describe, expect, it } from 'vitest'
import { wetRoadFragment } from '@/phaser/rendering/wetRoadShader'

describe('wet road shader variants', () => {
  it('uses the same road mask and normal atlas on both GPU tiers but only High renders impacts', () => {
    const high = wetRoadFragment(true, 16)
    const medium = wetRoadFragment(false, 6)
    for (const source of [high, medium]) {
      expect(source).toContain('texture2D(roadMask')
      expect(source).toContain('texture2D(roadNormals')
      expect(source).toContain('mask.a < .01')
      expect(source).toContain('source.xy - world')
      expect(source).toContain('vec2(outTexCoord.x, 1.0 - outTexCoord.y)')
      expect(source).toContain('worldOrigin + worldUV * worldExtent')
    }
    expect(high).toContain('distanceToDrop')
    expect(medium).not.toContain('distanceToDrop')
    expect(high.match(/uniform vec4 light\d+;/g)).toHaveLength(16)
    expect(medium.match(/uniform vec4 light\d+;/g)).toHaveLength(6)
  })
  it('samples actual scenery only when a reflection texture is available, without replacing existing lights', () => {
    const withScenery = wetRoadFragment(true, 16, true)
    const withoutScenery = wetRoadFragment(true, 16)
    expect(withScenery).toContain('texture2D(sceneryReflection, reflectionUV)')
    expect(withScenery).toContain('puddle * objectReflection.a')
    expect(withScenery).toContain('smoothstep(0.52, 0.67, basin)')
    expect(withScenery).toContain('sky * mix(.90, 1.45, night)')
    expect(withScenery).toContain('reflectedBase + reflections * 1.28')
    expect(withScenery.indexOf('mask.a < .01')).toBeLessThan(withScenery.indexOf('texture2D(sceneryReflection'))
    expect(withoutScenery).not.toContain('sceneryReflection')
  })

  it('keeps all four daylight finishes distinct on Medium without adding a texture sample', () => {
    const variants = (['grass', 'desert', 'cityscape', 'kids-room'] as const)
      .map(environment => wetRoadFragment(false, 6, true, environment))
    expect(new Set(variants).size).toBe(4)
    for (const variant of variants) {
      expect(variant.match(/texture2D\(/g)).toHaveLength(3)
      expect(variant.indexOf('finish < .80')).toBeLessThan(variant.indexOf('texture2D(roadNormals'))
      expect(variant).not.toContain('distanceToDrop')
    }
  })

  it('uses the asphalt normal and road direction to break daylight sheen inside the shared pools', () => {
    const medium = wetRoadFragment(false, 6, true)
    expect(medium).toContain('dot(micro,')
    expect(medium).toContain('abs(crossRoad)')
    expect(medium).toContain('float streak = puddle * smoothstep')
    expect(medium).toContain('mix(daySheen, puddle, night)')
    expect(medium).toContain('mix(.24 + daySheen * .45, .23 + puddle * .59, night)')
    expect(medium).toContain('sceneryWeight = puddle * objectReflection.a')
  })
})
