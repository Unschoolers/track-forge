import { expect, it } from 'vitest'
import { decodeCupSubmission, matchesWeeklyCup, resolveWeeklyCupFromCalendar, weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { compileWeeklyEvents, WEEKLY_EVENTS, type WeeklyEventDefinition } from '@/domain/race/weeklyEvents'
import { decodeWeeklyLeaderGhost, decodeWeeklySubmissionGhosts } from '@/domain/race/weeklyCupGhost'

const week = WEEKLY_CUP_START + 14
const override: WeeklyEventDefinition = {
  date: '2026-12-14', id: 'green-override', title: 'Green Cup', kind: 'standard', car: 'green',
  trackIds: ['official-greenway', 'official-harbor-grid', 'official-canyon-run'],
}
const calendar = compileWeeklyEvents([...WEEKLY_EVENTS, override])
const resolve = (id: number) => resolveWeeklyCupFromCalendar(id, calendar)
const event = resolve(week)
const run = { board: 'weekly-v2' as const, week, difficulty: 'normal' as const, car: event.car,
  rounds: event.trackIds.map(() => ({ points: 10, timeMs: 10000 })) }

it('resolves an override without changing historical events or the following standard rotation', () => {
  expect(event).toMatchObject({ title: 'Green Cup', car: 'green', trackIds: override.trackIds,
    reward: 'green:world-cup-racer', special: null })
  expect(resolve(week - 7)).toEqual(weeklyCup(week - 7))
  expect(resolve(week + 7)).toEqual(weeklyCup(week + 7))
  expect(weeklyCup(week).car).toBe('yellow')
})

it('uses the supplied event rather than the bundled event for lineup and score validation', () => {
  expect(matchesWeeklyCup(week, override.trackIds, resolve)).toBe(true)
  expect(matchesWeeklyCup(week, [...override.trackIds].reverse(), resolve)).toBe(false)
  expect(decodeCupSubmission(run, resolve)).toEqual(run)
  expect(decodeCupSubmission(run)).toBeUndefined()
  expect(decodeCupSubmission({ ...run, car: 'yellow' }, resolve)).toBeUndefined()
})

it('validates submitted and leader ghosts against that same event', () => {
  const pose = { x: 0, y: 0, z: 0, angle: 0, structureRunId: null }
  const rounds = event.trackIds.map(trackId => ({ trackId, revision: 0,
    replay: { car: event.car, laps: 1, time: 10, frames: [{ ...pose, t: 0 }, { ...pose, t: 10 }], splits: [10] } }))
  const leader = { name: 'Racer', timeMs: 30000, rounds }
  expect(decodeWeeklySubmissionGhosts(rounds, run, resolve)).toEqual(rounds)
  expect(decodeWeeklySubmissionGhosts(rounds, run)).toBeUndefined()
  expect(decodeWeeklySubmissionGhosts(rounds.slice().reverse(), run, resolve)).toBeUndefined()
  expect(decodeWeeklyLeaderGhost(leader, week, resolve)).toEqual(leader)
  expect(decodeWeeklyLeaderGhost(leader, week)).toBeUndefined()
})
