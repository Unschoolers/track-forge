import { describe, expect, it } from 'vitest'
import { createCatalogPreview, decodeCatalogPreview } from '@/domain/track/catalogPreview'

describe('catalog preview surfaces', () => {
  it('retains sampled surfaces through the wire projection', () => {
    const preview = createCatalogPreview({ closed: true, points: [
      { x: 0, y: 0, surface: 'street' },
      { x: 10, y: 0, surface: 'dirt' },
      { x: 10, y: 10, surface: 'ice' },
    ] }, 'grass')
    expect(preview.points.map(point => point.surface)).toEqual(['street', 'dirt', 'ice'])
    expect(decodeCatalogPreview(preview)).toEqual(preview)
  })

  it('accepts legacy previews without surface metadata', () => {
    const preview = { closed: false, environmentId: 'grass', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }
    expect(decodeCatalogPreview(preview)).toEqual(preview)
  })

  it('projects alternate arms into the same bounds and preserves them on decode', () => {
    const preview = createCatalogPreview({
      closed: false,
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      splits: [{ path: { closed: false, points: [
        { x: 0, y: 0 }, { x: 50, y: -100, surface: 'dirt' }, { x: 100, y: 0 },
      ] } }],
    }, 'desert')
    expect(preview.splits?.[0]?.path.points).toEqual([
      { x: 0, y: 1000 }, { x: 500, y: 0, surface: 'dirt' }, { x: 1000, y: 1000 },
    ])
    expect(decodeCatalogPreview(preview)).toEqual(preview)
  })

  it('rejects unknown surface metadata', () => {
    expect(() => decodeCatalogPreview({ closed: false, environmentId: 'grass',
      points: [{ x: 0, y: 0, surface: 'unknown' }, { x: 10, y: 0 }] })).toThrow('Invalid catalog preview surface.')
  })
})
