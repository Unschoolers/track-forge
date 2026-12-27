import { asTrackId, type TerrainCell, type Track, type TrackPoint } from '@/domain/model'

// The long straight crosses the lower road and water, then climbs both
// terraces. The return road passes underneath the same bridge.
const route = [
  [-1632, 0], [-1392, 0], [-1088, 0], [-480, 0], [-224, 0], [96, 0],
  [416, 0], [728, 0], [970, 0], [1180, 80], [1260, 320], [1120, 558],
  [848, 660], [514, 610], [232, 490], [-40, 540], [-360, 692], [-630, 640],
  [-800, 440], [-800, 194], [-800, -280], [-898, -508], [-1140, -600],
  [-1540, -557], [-1774, -394], [-1810, -160], [-1632, 0],
] as const

function ridgeCell(column: number, row: number): TerrainCell | undefined {
  const x = column + 0.5, y = row + 0.5
  const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
    ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1
  if (ellipse(2, 0, 7, 8) || ellipse(6, -4, 4, 4)) return { column, row, kind: 'hill', level: 2 }
  if (ellipse(2, 0, 13, 11) || ellipse(-6, 4, 6, 5)) return { column, row, kind: 'hill' }
  const inlet = Math.abs(x + 25) > 2 && ellipse(-25, -1, 6, 11)
  const lake = ellipse(20, -4, 9, 7) && y < -2 && !ellipse(20, -6, 2, 2)
  return inlet || lake ? { column, row, kind: 'water' } : undefined
}

function ridgeTerrain(): TerrainCell[] {
  const cells: TerrainCell[] = []
  for (let row = -14; row < 14; row++) {
    for (let column = -36; column < 32; column++) {
      const cell = ridgeCell(column, row)
      if (cell) cells.push(cell)
    }
  }
  return cells
}

export function ridgeRun(reversed = false): Track {
  const points = route.map(([x, y], index): TrackPoint => ({
    id: `ridge-${index}`, x, y, surface: 'street', curve: 'smooth', tension: 0.5,
    structure: index === 2 ? 'overpass' : 'surface',
  }))
  return {
    id: asTrackId(reversed ? 'ridge-run-reverse' : 'ridge-run'), name: reversed ? 'Ridge Run Reverse' : 'Ridge Run',
    version: 8, environmentId: 'grass',
    routeKind: 'circuit', points, trees: [], scenery: [], lighting: 'day',
    terrain: { cellSize: 32, cells: ridgeTerrain() },
    start: { ratio: reversed ? 0.28 : 0.035, reversed },
    recoveryCheckpoints: [0.2, 0.45, 0.72], createdAt: 1, updatedAt: 1,
  }
}
