import { compareSectors } from '@/application/race/raceCoaching'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createRace } from '@/domain/race/raceFactory'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { OFFICIAL_CIRCUITS } from '@/domain/track/officialCircuits'
import { createResultsModal, createSectorResult } from '@/ui/modals/resultsModal'
import { activate, noop } from './fixtures'

const track = OFFICIAL_CIRCUITS[2].track
const practiceGate = 4
const crossings = [
  { ratio: 0.16, player: 7.124, rival: 7.621 },
  { ratio: 0.31, player: 12.808, rival: 12.074 },
  { ratio: 0.52, player: 22.401, rival: 21.722 },
  { ratio: 0.78, player: 29.679, rival: 27.694 },
]
const finish = { player: 46.539, rival: 46.892 }

export function sectorResultPreview() {
  return createSectorResult({
    trackId: track.id, trackName: track.name, outcome: 'finished', mode: 'time-trial', practiceOnly: true,
    playerTime: 8.326, playerPlace: 1, standings: [], highScores: [], newRecord: false,
  }, practiceGate, { retry: noop, home: noop, fullRace: noop })
}

export function trainingPreview(open: boolean, practiceSector?: (gate: number) => void) {
  const route = createRace({ path: new TrackGeometryService().get(track).path, playerCar: 'blue', difficulty: 'normal',
    laps: 1, recoveryCheckpoints: crossings.map(gate => gate.ratio) })
  const clocks = [...crossings, finish]
  const splits = clocks.map(({ player }, i) => ({ lap: 0, gate: i + 1, time: player }))
  const target = clocks.map(gate => gate.rival)
  const laps = compareSectors(route, splits, target, finish.player, finish.rival)
  if (!laps) throw new Error('Invalid training preview')
  const previous = DEFAULT_PLAYER_BUILDS.blue
  const clock = {
    trackId: track.id, trackName: track.name, outcome: 'finished', mode: 'time-trial',
    playerTime: finish.player, ghostTime: finish.rival, playerPlace: 1, standings: [], highScores: [], newRecord: false, splits,
  } as const
  if (practiceSector) {
    return activate(createResultsModal(clock, { retry: noop, home: noop, practiceSector,
      coaching: { route, laps, origin: 'personal', estimated: false } }), 'race-details')
  }
  const screen = createResultsModal({ ...clock, practiceOnly: true }, {
    retry: noop, home: noop, training: { phase: 'finished', elapsed: finish.player, lap: 1, totalLaps: 1, countdown: 0,
      vehicleCount: 1, position: 1, trainingBestRace: finish.player, lastLapTime: finish.player, bestLapTime: finish.player, trainingLapGap: -0.418 },
    coaching: { route, laps, origin: 'weekly', estimated: false },
    trainingComparison: { previous, current: { ...previous, speed: 7, braking: 3 }, previousTime: 46.957, timeDelta: -0.418 },
  })
  return open ? activate(screen, 'race-details') : screen
}
