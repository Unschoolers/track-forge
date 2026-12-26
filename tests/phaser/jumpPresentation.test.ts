import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import { jumpLipCoordinates } from '@/domain/track/roadSurface'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { bridgeRenderPasses, buildBridgePresentation } from '@/phaser/rendering/bridgeRenderer'
import { bridgePaintCommands } from '@/presentation/environments/bridgeMaterials'
import { bridgeBitmapPrimitives } from '@/presentation/environments/meadowBitmapTiles'
import { requireFixture } from '../fixtures/requireFixture'
import { reverseJumpCircuit } from '../fixtures/reverseJumpCircuit'

describe.each([false, true])('jump deck with reversed=%s', reversed => {
  const track = reverseJumpCircuit([1, 3])
  const geometry = buildTrackGeometry({ ...track, start: { ratio: 0.55, reversed } })
  const { jumpLips } = geometry.path.roadSurface

  it.each(['terrain', 'local-ground'] as const)('keeps each takeoff marking on the raised deck in %s lighting', mode => {
    const primitives = buildBridgePresentation(geometry, mode)
    const { deck, rampApproach } = bridgeRenderPasses(primitives)
    const cues = deck.filter(item => item.kind === 'jump-lip')
    expect(jumpLips).toHaveLength(2)
    expect(cues).toHaveLength(jumpLips.length)
    expect(rampApproach.some(item => item.kind === 'jump-lip')).toBe(false)
    const overlay = bridgeBitmapPrimitives(primitives, false)
    for (const [index, lip] of jumpLips.entries()) {
      const cue = requireFixture(cues[index])
      if (cue.kind !== 'jump-lip') throw new Error('Missing raised jump marking')
      expect(overlay).toContain(cue)
      expect(cue.deckHeight).toBeCloseTo(lip.height)
      const [a, b, c, d] = cue.polygon.map(point => jumpLipCoordinates(lip, point))
      expect(a?.along).toBeCloseTo(0)
      expect(b?.along).toBeCloseTo(0)
      expect(c?.along).toBeLessThan(0)
      expect(d?.along).toBeLessThan(0)
      for (const night of [false, true]) {
        const commands = bridgePaintCommands(cue, 'grass', night, true)
        expect(commands.length).toBeGreaterThan(0)
        expect(commands).toEqual(bridgePaintCommands(cue, 'grass', night))
      }
    }
  })

  it('keeps long sun shadows translucent and the solid edge shallow', () => {
    const primitives = buildBridgePresentation(geometry)
    const faces = primitives.filter(p => p.kind === 'side-face')
    const shadows = primitives.filter(p => p.kind === 'shadow-core')
    expect(Math.max(...shadows.map(p => p.projectedDistance))).toBeGreaterThan(WORLD_ELEVATION.levelHeight)
    expect(faces.length).toBeGreaterThan(0)
    for (const face of faces) {
      if (face.kind !== 'side-face') throw new Error('Expected a solid edge')
      const [a, b, c, d] = face.polygon
      expect(Math.hypot(a.x - d.x, a.y - d.y)).toBeLessThan(5)
      expect(Math.hypot(b.x - c.x, b.y - c.y)).toBeLessThan(5)
    }
  })
})
