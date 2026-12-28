const CELL_SIZE = 32
const CELL_CENTER = 0.5
const ROAD = [
  { x: -160, y: 120 }, { x: 5, y: 100 }, { x: 185, y: 158 }, { x: 354, y: 158 }, { x: 507, y: 27 }, { x: 472, y: -166 },
  { x: 290, y: -239 }, { x: 55, y: -233 }, { x: -215, y: -188 }, { x: -461, y: -246 }, { x: -620, y: -195 },
  { x: -688, y: -22 }, { x: -597, y: 119 }, { x: -402, y: 203 }, { x: -286, y: 185 }, { x: -160, y: 120 },
]
const PATCHES = [
  { kind: 'dark-forest', x: -340, y: -28, width: 250, height: 150, density: 96 },
  { kind: 'forest', x: 310, y: -46, width: 186, height: 135, density: 92 },
  { kind: 'rocky', x: -138, y: -61, width: 110, height: 85, density: 92 },
  { kind: 'wetlands', x: 44, y: -66, width: 174, height: 111, density: 86 },
  { kind: 'forest', x: -385, y: 321, width: 202, height: 92, density: 88 },
  { kind: 'spectators', x: -125, y: 210, width: 196, height: 67, density: 100 },
  { kind: 'spectators', x: 207, y: 247, width: 169, height: 64, density: 100 },
]
const POND = { x: 45, y: -67, width: 159, height: 83 }
const SEED = 8
const CHECKPOINTS = { quarter: 0.25, halfway: 0.5, threeQuarters: 0.75 }

function cellsInEllipse({ x, y, width, height }) {
  const cells = []
  const top = Math.floor((y - height) / CELL_SIZE)
  const bottom = Math.floor((y + height) / CELL_SIZE)
  const left = Math.floor((x - width) / CELL_SIZE)
  const right = Math.floor((x + width) / CELL_SIZE)
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const centerX = (column + CELL_CENTER) * CELL_SIZE
      const centerY = (row + CELL_CENTER) * CELL_SIZE
      if (Math.hypot((centerX - x) / width, (centerY - y) / height) < 1) cells.push({ column, row })
    }
  }
  return cells
}

function fixtureZones() {
  const zones = new Map()
  for (const { kind, density, ...patch } of PATCHES) {
    for (const { column, row } of cellsInEllipse(patch)) {
      zones.set(`${column}:${row}`, { x: column, y: row, kind, density, seed: SEED })
    }
  }
  return [...zones.values()]
}

/** Synthetic Meadow course with dry verges around a shoreline. */
export function lakesideExport() {
  const track = {
    id: 'qa-scene-check-lakeside', name: 'Lakeside', version: 8, environmentId: 'grass',
    lighting: 'day', routeKind: 'circuit', trees: [], scenery: [],
    points: ROAD.map(({ x, y }, index) => ({
      x, y, id: `point-${index}`, surface: 'street', curve: 'smooth', tension: 0.5,
    })),
    terrain: { cellSize: CELL_SIZE, cells: cellsInEllipse(POND).map(cell => ({ ...cell, kind: 'water' })) },
    sceneryZones: fixtureZones(), recoveryCheckpoints: Object.values(CHECKPOINTS), createdAt: 1, updatedAt: 1,
  }
  return Buffer.from(JSON.stringify({ format: 'trackforge-track', formatVersion: 1, track }))
}
