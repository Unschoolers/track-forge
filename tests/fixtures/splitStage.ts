import { asTrackId, type Track } from '../../src/domain/model.js'

export function splitStage(): Track {
  return {
    id: asTrackId('paired-stage'), version: 8, name: 'Harbour bypass', routeKind: 'point-to-point',
    points: Array.from({ length: 17 }, (_, i) => ({ id: `road-${i}`, x: i * 100, y: 0, surface: 'street' })),
    splits: [{
      id: 'detour',
      entry: { sectionId: 'road-3', fraction: 0 },
      exit: { sectionId: 'road-12', fraction: 0 },
      interior: [500, 750, 1000].map(x => ({ x, y: x === 750 ? -156 : -85, surface: 'street' })),
    }],
    trees: [], terrain: { cellSize: 32, cells: [] }, lighting: 'day', createdAt: 1, updatedAt: 1,
    recoveryCheckpoints: [0.9],
  }
}
