import { expect, it } from 'vitest'
import { questEventForRace } from '@/application/progression/questService'
import type { RaceResult } from '@/application/race/raceSession'
import { asTrackId } from '@/domain/model'

it('never converts a practice result into quest activity', () => {
  const result: RaceResult = { practiceOnly: true, mode: 'normal', outcome: 'finished', trackId: asTrackId('track'), trackName: 'Track', playerPlace: 1, playerTime: 12, newRecord: false, standings: [], highScores: [] }
  expect(questEventForRace(result)).toBeNull()
})
