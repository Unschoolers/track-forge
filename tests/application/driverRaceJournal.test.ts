import { expect, it } from 'vitest'
import { DriverRaceJournal, type CareerRaceDiagnostic } from '@/application/progression/driverRaceJournal'
import { memoryStorage } from '../fixtures/scenarioMemoryStorage'

function entry(index: number): CareerRaceDiagnostic {
  return { id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, at: index, course: 'v3:0123456789abcdef',
    car: 'red', mode: 'ghost', outcome: 'finished', playerTime: 20, ghostTime: 21, ghostOrigin: 'personal',
    ghostOutcome: 'won', recoveryFree: true, personalGhostBeaten: true, raceId: null, status: 'submitted' }
}

it('retains ten attempts after restart, updates by run and isolates accounts', () => {
  const storage = memoryStorage()
  const journal = new DriverRaceJournal(storage)
  for (let index = 1; index <= 12; index++) journal.record('private-owner', entry(index))
  journal.record('private-owner', { ...entry(11), status: 'finish-unconfirmed' })
  const restarted = new DriverRaceJournal(storage)
  const result = restarted.history('private-owner')
  expect(result.recent.map(item => item.at)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  expect(result.recent[8]?.status).toBe('finish-unconfirmed')
  expect(JSON.stringify(result)).not.toContain('private-owner')
  expect(restarted.history('other').recent).toEqual([])
  expect(restarted.history('private-owner')).toEqual(result)
})

it('reports failed persistence while retaining the current session diagnostic', () => {
  const storage = { ...memoryStorage(), set: () => false }
  const journal = new DriverRaceJournal(storage)
  journal.record('owner', entry(1))
  expect(journal.history('owner')).toEqual({ recent: [entry(1)], storageError: 'write-failed' })
})
