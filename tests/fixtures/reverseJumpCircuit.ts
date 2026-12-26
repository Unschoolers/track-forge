import { asTrackId, type Track, type TrackPoint } from '../../src/domain/model'
import { EMPTY_TERRAIN } from '../../src/domain/terrain/terrainField'
import { requireFixture } from './requireFixture'

const controls = [
  [-600, 0], [-420, 0], [-220, 0], [0, 0], [120, 0], [300, 0],
  [500, 0], [500, 450], [-600, 450],
] as const

export function reverseJumpCircuit(jumpSegments = [3], firstPoint = 0): Track {
  const points = controls.map(([x, y], index): TrackPoint => ({
    id: `point-${index}`, x, y, curve: 'corner', surface: 'street',
    structure: jumpSegments.includes(index) ? 'jump' : 'surface',
  }))
  const ordered = [...points.slice(firstPoint), ...points.slice(0, firstPoint)]
  return {
    id: asTrackId('reverse-jump-circuit'), name: 'Reverse jump circuit', version: 8,
    routeKind: 'circuit', points: [...ordered, requireFixture(ordered[0])], trees: [],
    terrain: EMPTY_TERRAIN, lighting: 'day', start: { ratio: 0.55, reversed: true },
    recoveryCheckpoints: [0.2, 0.7], createdAt: 1, updatedAt: 1,
  }
}
