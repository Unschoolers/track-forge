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
})
