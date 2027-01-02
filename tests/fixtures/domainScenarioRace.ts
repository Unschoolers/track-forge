import { createRace, type CreateRaceOptions } from '@/domain/race/raceFactory'
import type { RoadPath } from '@/domain/track/pathBuilder'

type QuarterCheckpointOptions = Omit<Partial<CreateRaceOptions>, 'path' | 'laps' | 'recoveryCheckpoints'>

export function quarterCheckpointRace(path: RoadPath, laps: number, options: QuarterCheckpointOptions = {}) {
  return createRace({
    path,
    laps,
    recoveryCheckpoints: [0.25, 0.5, 0.75],
    playerCar: 'blue',
    difficulty: 'normal',
    ...options,
  })
}
