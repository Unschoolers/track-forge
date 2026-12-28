import { expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { frontageStyle, streetFrontages } from '@/presentation/environments/streetFrontages'
import { zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'

const terrain = { cellSize: 32, cells: [] }
const arc = Array.from({ length: 25 }, (_, index) => ({
  x: 500 * Math.cos(index * Math.PI / 48), y: 500 * Math.sin(index * Math.PI / 48), surface: 'street' as const,
}))
const { path } = buildTrackGeometry({ terrain, routeKind: 'point-to-point', points: arc })

it('fits two parallel rows around a bend, reserving extra lots along the outer edge', () => {
  const lots = streetFrontages(path)
  expect(streetFrontages(path)).toBe(lots)
  const positions = [...lots.values()]
  expect(new Set(positions.map(p => p.setback)).size).toBe(2)
  const outside = positions.filter(p => Math.hypot(p.x, p.y) > 500)
  expect(outside.length).toBeGreaterThan(positions.length / 2)
  const sample = zoneRoadLookup(path)
  for (const lot of positions) expect(Math.abs(sample(lot).distance - lot.setback)).toBeLessThan(4)
})

it('varies neighboring façades predictably and preserves the sequence under a density edit', () => {
  const cell = { x: 1, y: 2, seed: 11, density: 100, kind: 'city-old-town' } as const
  const styles = [...streetFrontages(path).values()].map(lot => frontageStyle(cell, lot))
  expect(new Set(styles).size).toBe(8)
  expect(styles.slice(1, 8).every((style, i) => style !== styles[i])).toBe(true)
  expect([...streetFrontages(path).values()].map(lot => frontageStyle({ ...cell, density: 30 }, lot))).toEqual(styles)
})
