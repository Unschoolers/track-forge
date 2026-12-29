import { compareSectors } from '@/application/race/raceCoaching'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { createResultsModal, createSectorResult } from '@/ui/modals/resultsModal'
import { activate, noop } from './fixtures'

const track = OFFICIAL_CIRCUITS[2].track

export function sectorResultPreview() {
  return createSectorResult({
    trackId: track.id, trackName: track.name, outcome: 'finished', mode: 'time-trial', practiceOnly: true,
    playerTime: 8.326, playerPlace: 1, standings: [], highScores: [], newRecord: false,
  }, 4, { retry: noop, home: noop, fullRace: noop })
}

export function trainingPreview(open: boolean, practiceSector?: (gate: number) => void) {
  const route = createRace({ path: new TrackGeometryService().get(track).path, playerCar: 'blue', difficulty: 'normal',
    laps: 1, recoveryCheckpoints: [0.16, 0.31, 0.52, 0.78] })
  const splits = [7.124, 12.808, 22.401, 29.679, 46.539].map((time, i) => ({ lap: 0, gate: i + 1, time }))
  const target = [7.621, 12.074, 21.722, 27.694, 46.892]
  const laps = compareSectors(route, splits, target, 46.539, 46.892)
  if (!laps) throw new Error('Invalid training preview')
  const previous = DEFAULT_PLAYER_BUILDS.blue
  const clock = {
    trackId: track.id, trackName: track.name, outcome: 'finished', mode: 'time-trial',
    playerTime: 46.539, ghostTime: 46.892, playerPlace: 1, standings: [], highScores: [], newRecord: false, splits,
  } as const
  if (practiceSector) {
    return activate(createResultsModal(clock, { retry: noop, home: noop, practiceSector,
      coaching: { route, laps, origin: 'personal', estimated: false } }), 'race-details')
  }
  const screen = createResultsModal({ ...clock, practiceOnly: true }, {
    retry: noop, home: noop, training: { phase: 'finished', elapsed: 46.539, lap: 1, totalLaps: 1, countdown: 0,
      vehicleCount: 1, position: 1, trainingBestRace: 46.539, lastLapTime: 46.539, bestLapTime: 46.539, trainingLapGap: -0.418 },
    coaching: { route, laps, origin: 'weekly', estimated: false },
    trainingComparison: { previous, current: { ...previous, speed: 7, braking: 3 }, previousTime: 46.957, timeDelta: -0.418 },
  })
  return open ? activate(screen, 'race-details') : screen
}
