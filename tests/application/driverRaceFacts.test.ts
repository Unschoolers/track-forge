import { describe, expect, it } from 'vitest'
import { driverRaceFacts } from '@/application/progression/driverRaceFacts'
import type { RaceSessionSnapshot } from '@/application/race/raceSessionTypes'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'

const track = createStarterTrack(asTrackId('mastery-course'), 1)
const base: RaceSessionSnapshot = {
  runId: 1, playerRecovered: false, track, state: null,
  setup: { car: 'blue', difficulty: 'hard', laps: 1, mode: 'normal' },
  telemetry: { phase: 'finished', countdown: 0, elapsed: 20, position: 1, vehicleCount: 2, lap: 1, totalLaps: 1 },
  standings: [],
  result: { mode: 'normal', outcome: 'finished', trackId: track.id, trackName: track.name, playerPlace: 1, playerTime: 20,
    newRecord: false, standings: [{ id: 'rival', car: 'red', player: false, place: 2, finishTime: 25, lap: 1 }], highScores: [] },
}

describe('driver race facts', () => {
  it('uses real results and recovery evidence without calculating client XP', () => {
    expect(driverRaceFacts(base)).toMatchObject({ car: 'blue', elapsedMs: 20000, competitiveWin: true,
      hardDifficulty: true, recoveryFree: true, beatPersonalGhost: false })
    expect(driverRaceFacts({ ...base, playerRecovered: true })?.recoveryFree).toBe(false)
    const { playerRecovered: _playerRecovered, ...missingRecovery } = base
    expect(driverRaceFacts(missingRecovery)).toBeNull()
  })

  it('does not award facts for abandoned or non-scoring modes', () => {
    const result = base.result
    if (!result || !base.setup) throw new Error('Missing race fixture.')
    expect(driverRaceFacts({ ...base, result: { ...result, outcome: 'abandoned' } })).toBeNull()
    expect(driverRaceFacts({ ...base, result: { ...result, practiceOnly: true } })).toBeNull()
    for (const mode of ['nearby', 'boost-practice'] as const) {
      expect(driverRaceFacts({ ...base, setup: { ...base.setup, mode }, result: { ...result, mode } })).toBeNull()
    }
  })

  it('does not treat a ghost or remote Cup opponent as a competitive win or personal ghost', () => {
    if (!base.setup || !base.result) throw new Error('Missing race fixture.')
    const ghost: RaceSessionSnapshot = { ...base, ghostOrigin: 'personal', setup: { ...base.setup, mode: 'ghost' },
      result: { ...base.result, mode: 'ghost', ghostTime: 21 } }
    expect(driverRaceFacts(ghost)).toMatchObject({ competitiveWin: false, beatPersonalGhost: true })
    expect(driverRaceFacts({ ...ghost, ghostOrigin: 'weekly', setup: { ...base.setup, mode: 'ghost', weeklyGhost: null } })?.beatPersonalGhost).toBe(false)
    expect(driverRaceFacts({ ...ghost, ghostOrigin: 'creator' })?.beatPersonalGhost).toBe(false)
    expect(driverRaceFacts({ ...ghost, ghostOrigin: 'friend' })?.beatPersonalGhost).toBe(false)
    expect(driverRaceFacts({ ...ghost, result: { ...base.result, mode: 'ghost', ghostTime: 20.0001 } })?.beatPersonalGhost).toBe(false)
    expect(driverRaceFacts({ ...ghost, result: { ...base.result, mode: 'ghost', ghostTime: 19 } })?.beatPersonalGhost).toBe(false)
  })
})

it('requires both a creator win and a faster time than the pre-race personal target', () => {
  if (!base.setup || !base.result) throw new Error('Missing race fixture.')
  const result = { ...base.result, mode: 'ghost' as const, ghostTime: 21 }
  const creator: RaceSessionSnapshot = { ...base, ghostOrigin: 'creator', setup: { ...base.setup, mode: 'ghost' },
    result, personalGhostTime: 22 }
  expect(driverRaceFacts(creator)?.beatPersonalGhost).toBe(true)
  expect(driverRaceFacts({ ...creator, personalGhostTime: 20.0001 })?.beatPersonalGhost).toBe(false)
  expect(driverRaceFacts({ ...creator, result: { ...result, ghostTime: 19 } })?.beatPersonalGhost).toBe(false)
  expect(driverRaceFacts({ ...creator, ghostOrigin: 'friend' })?.beatPersonalGhost).toBe(false)
  expect(driverRaceFacts({ ...creator, ghostOrigin: 'weekly' })?.beatPersonalGhost).toBe(false)
})
