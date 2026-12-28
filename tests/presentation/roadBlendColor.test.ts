import { describe, expect, it } from 'vitest'
import { roadBlendColor, roadBlendCss } from '@/presentation/environments/roadBlendColor'
import type { RoadSurfaceBlend } from '@/presentation/environments/roadSurfaceBlend'

const streetToDirt: RoadSurfaceBlend = { before: 'street', after: 'dirt', offset: -3, radius: 26 }

describe('road blend colors', () => {
  it('mixes the corresponding existing road or edge palette at the section midpoint', () => {
    expect(roadBlendColor(streetToDirt, 6, 'cityscape', 'road')).toBe(0x5e6161)
    expect(roadBlendColor(streetToDirt, 6, 'cityscape', 'edge')).toBe(0xb0b1ac)
    expect(roadBlendColor(streetToDirt, 6, 'cityscape', 'nightRoad')).toBe(0x374044)
    expect(roadBlendColor(streetToDirt, 6, 'cityscape', 'nightEdge')).toBe(0x728286)
    expect(roadBlendCss(streetToDirt, 6, 'cityscape', 'nightRoad')).toBe('#374044')
  })

  it('matches the painted end and start colors of adjacent shoulder gradients at night', () => {
    const end = roadBlendCss({ ...streetToDirt, offset: -6 }, 6, 'desert', 'nightEdge', 1)
    const start = roadBlendCss({ ...streetToDirt, offset: 0 }, 6, 'desert', 'nightEdge', 0)
    expect(end).toBe(start)
    expect(start).toBe(roadBlendCss(streetToDirt, 6, 'desert', 'nightEdge'))
  })

  it('recovers both original colors outside the blend window', () => {
    expect(roadBlendColor({ ...streetToDirt, offset: -30 }, 6, 'cityscape', 'nightRoad')).toBe(0x293741)
    expect(roadBlendColor({ ...streetToDirt, offset: 23 }, 6, 'cityscape', 'nightRoad')).toBe(0x454947)
  })
})
