import type { TerrainCell, TrackPoint } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'

export function terrainRectangle(
  minimumColumn: number,
  maximumColumn: number,
  minimumRow: number,
  maximumRow: number,
): readonly Pick<TerrainCell, 'column' | 'row'>[] {
  const cells: Pick<TerrainCell, 'column' | 'row'>[] = []
  for (let row = minimumRow; row <= maximumRow; row += 1) {
    for (let column = minimumColumn; column <= maximumColumn; column += 1) {
      cells.push({ column, row })
    }
  }
  return cells
}

export function closedHairpin() {
  return buildRoadPath([
    { x: 0, y: 0, surface: 'street' },
    { x: 600, y: 0, surface: 'street' },
    { x: 600, y: 50, surface: 'street' },
    { x: 0, y: 50, surface: 'street' },
    { x: -300, y: 50, surface: 'street' },
    { x: -300, y: -150, surface: 'street' },
    { x: -300, y: -300, surface: 'street' },
    { x: 0, y: -300, surface: 'street' },
    { x: 0, y: 0, surface: 'street' },
  ], EMPTY_TERRAIN)
}

// The two branches at the crossing are 73 road samples apart.
export function nearbyCrossingPoints(raisedDeck: boolean): readonly TrackPoint[] {
  return [
    { x: -84, y: -70, surface: 'street' },
    { x: 84, y: 70, surface: 'street' },
    { x: -84, y: 70, surface: 'street', ...(raisedDeck ? { structure: 'overpass' } : {}) },
    { x: 84, y: -70, surface: 'street' },
    { x: 300, y: -70, surface: 'street' },
    { x: 300, y: -300, surface: 'street' },
    { x: -300, y: -300, surface: 'street' },
    { x: -300, y: -70, surface: 'street' },
    { x: -84, y: -70, surface: 'street' },
  ]
}
