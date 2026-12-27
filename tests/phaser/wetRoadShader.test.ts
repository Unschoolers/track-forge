import { describe, expect, it } from 'vitest'
import { wetRoadFragment } from '@/phaser/rendering/wetRoadShader'

describe('wet road shader variants', () => {
  it('uses the same road mask and normal atlas with quality-specific rain impacts', () => {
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
    expect(medium).toContain('time > 0.0 && film > .32')
    expect(medium).toContain('length(point) - age * .45')
    expect(high.match(/uniform vec4 light\d+;/g)).toHaveLength(16)
    expect(medium.match(/uniform vec4 light\d+;/g)).toHaveLength(6)
  })
  it('samples actual scenery only when a reflection texture is available, without replacing existing lights', () => {
    const withScenery = wetRoadFragment(true, 16, true)
    const withoutScenery = wetRoadFragment(true, 16)
    expect(withScenery).toContain('texture2D(sceneryReflection, reflectionUV)')
    expect(withScenery).toContain('puddle * objectReflection.a')
    expect(withScenery).toContain('smoothstep(0.52, 0.67, basin)')
    expect(withScenery).toContain('mix(dayReflection, nightBase, night)')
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

  it('uses the asphalt normal to distort a bounded cloud reflection over the shared wet film', () => {
    const medium = wetRoadFragment(false, 6, true)
    expect(medium).toContain('dot(micro,')
    expect(medium).toContain('wetCloud(skyUV + micro * .78)')
    expect(medium).toContain('float skyGlint = film * cloudEdge')
    expect(medium).toContain('mix(dayReflection, nightBase, night)')
    expect(medium).toContain('sceneryWeight = puddle * objectReflection.a')
  })

  it('uses a fixed night variant with road-aligned lights and the existing reflection budget', () => {
    const day = wetRoadFragment(false, 6, true, 'cityscape', false)
    const night = wetRoadFragment(false, 6, true, 'cityscape', true)
    expect(day).toContain('const float night = 0.0')
    expect(night).toContain('const float night = 1.0')
    expect(night).toContain('nightReflection(light0, world, tangent, micro, breakup)')
    expect(night).toContain('dot(delta, tangent)')
    expect(night).toContain('ring * mix(.62, .20 + lightEnergy * .75, night)')
    expect(night.match(/uniform vec4 light\d+;/g)).toHaveLength(6)
    expect(night.match(/texture2D\(/g)).toHaveLength(3)
  })
})
