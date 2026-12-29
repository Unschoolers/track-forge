import { expect, it } from 'vitest'
import type { RaceResult, RaceSetup } from '@/application/race/raceSessionTypes'
import { TrainingSetupHistory } from '@/application/race/trainingSetupComparison'
import { asTrackId } from '@/domain/model'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '@/domain/race/playerTuning'
import { createStarterTrack } from '@/domain/track/starterTrack'

it('only references a completed run on the same course revision and round settings', () => {
  const history = new TrainingSetupHistory()
  history.setScope('cup-profile')
  const track = { ...createStarterTrack(asTrackId('training'), 1), raceRevision: 1 }
  const previous = DEFAULT_PLAYER_BUILDS.blue
  const current = { ...previous, speed: 6, acceleration: 4 }
  const setup: RaceSetup = { car: 'blue', difficulty: 'normal', mode: 'time-trial', cupTraining: true, laps: 1, weather: 'clear',
    playerTuning: createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: previous }) }
  const result: RaceResult = { trackId: track.id, trackName: track.name, outcome: 'finished', playerPlace: 1, playerTime: 4,
    newRecord: false, standings: [], highScores: [], practiceOnly: true }
  const draft = { ...setup, playerTuning: createPlayerTuning({ revision: PLAYER_TUNING_REVISION, allocation: current }) }
  const finish = { track, setup: draft, result: { ...result, playerTime: 3.5 } }

  expect(history.finish({ track, setup, result })).toBeUndefined()
  expect(history.finish({ ...finish, track: { ...track, raceRevision: 2 } })).toBeUndefined()
  expect(history.finish({ ...finish, setup: { ...draft, weather: 'snowstorm' } })).toBeUndefined()
  expect(history.finish({ ...finish, result: { ...result, outcome: 'water', playerTime: null } })).toBeUndefined()
  expect(history.finish(finish)).toEqual({ previous, current, previousTime: 4, timeDelta: -0.5 })
})
