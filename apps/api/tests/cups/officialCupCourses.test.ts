import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { CUP_BOARDS, defaultWeeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { createCupAttempt, cupRoundAuthorization } from '../../src/cups/cupAttempt.js'
import { naturalPartitionedWindow } from '../../src/cups/cupPartitionCalendar.js'
import { cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { digest } from '../../src/tracks/trackBackup.js'

const compiled = (name: string) => new URL(`../../dist/apps/api/src/${name}.js`, import.meta.url).href
const validator = new URL('../../dist/apps/api/src/track-validator.mjs', import.meta.url).href
type Row = { id: string; trackId: string; userId: string; content: string; contentDigest: string }
const rows = new Map<string, Row>()
const create = vi.fn()
const container = {
  items: { create },
  item: (id: string, partition: string) => ({ read: async () => {
    expect(partition).toBe('weekly-cup-courses-v1')
    const resource = rows.get(id)
    if (!resource) throw { code: 404 }
    return { resource }
  } }),
}

// Exercise the packaged Node modules and the actual race-ready validator.
vi.mock('../../dist/apps/api/src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => container,
}))
const config = {} as ApiConfig
const ids = [...new Set(Object.values(CUP_BOARDS).flat())]
const sampleId = CUP_BOARDS['classic-v1'][0]

beforeEach(() => {
  rows.clear()
  create.mockReset()
  create.mockImplementation(async (row: Row) => {
    if (rows.has(row.id)) throw { code: 409 }
    rows.set(row.id, structuredClone(row))
  })
})

it('freezes every fixed course with stable ordered identities and preserves its geometry', async () => {
  const { storeOfficialCupCourses, readRemoteCupCourse } = await import(compiled('cups/weeklyCupCourseStore'))
  const { officialCupCourseExport } = await import(validator)
  const remoteIds: string[] = await storeOfficialCupCourses(config, ids)
  expect(remoteIds).toHaveLength(ids.length)
  for (const [index, nativeId] of ids.entries()) {
    const source = officialCupCourseExport(nativeId) as string
    const remoteId = `official-event-${digest(source)}`
    expect(remoteIds[index]).toBe(remoteId)
    const course = await readRemoteCupCourse(config, remoteId)
    expect(course.contentDigest).toBe(digest(course.content))
    const frozen = JSON.parse(course.content)
    const original = JSON.parse(source).track
    expect(frozen).toMatchObject({ id: remoteId, origin: 'seeded', version: 8,
      name: original.name, points: original.points, terrain: original.terrain,
      trees: original.trees, start: original.start, recoveryCheckpoints: original.recoveryCheckpoints,
      routeKind: original.routeKind, lighting: original.lighting })
  }
  expect(await storeOfficialCupCourses(config, ids)).toEqual(remoteIds)
  expect(rows.size).toBe(ids.length)
}, 30000)

it('authorizes each actual Blue fallback round with its frozen digest at the effective start', async () => {
  const { storeOfficialCupCourses, readRemoteCupCourse } = await import(compiled('cups/weeklyCupCourseStore'))
  const forecast = defaultWeeklyCup(20822)
  const trackIds: string[] = await storeOfficialCupCourses(config, forecast.trackIds)
  const snapshot = { ...forecast, trackIds, scoring: VERIFIED_CUP_SCORING }
  const revision = cupSnapshotRevision(snapshot)
  const effectiveWindow = naturalPartitionedWindow(snapshot.week)
  const courses = await Promise.all(trackIds.map(id => readRemoteCupCourse(config, id)))
  const source = { userId: '111', physicsVersion: digest('physics'), now: effectiveWindow.startsAt }
  const attempt = createCupAttempt({ ...source, courses, configuration: {
    schemaVersion: 1, source: 'published', snapshot, revision, effectiveWindow, calendarAdjusted: true,
  } })
  expect(attempt.rounds).toHaveLength(3)
  for (const [roundIndex, course] of courses.entries()) {
    const round = cupRoundAuthorization(attempt, { ...source, activeWeek: snapshot.week, activeRevision: revision, roundIndex })
    expect(round.revision).toEqual(course.contentDigest)
    expect(round.race).toMatchObject({ car: 'blue', laps: 1, cup: { roundIndex, weather: 'clear' } })
  }
})

it('rejects non-allowlisted IDs before writing any courses', async () => {
  const { storeOfficialCupCourses } = await import(compiled('cups/weeklyCupCourseStore'))
  await expect(storeOfficialCupCourses(config, [sampleId, 'official-vintage-rally'])).rejects.toThrow('Unknown official Cup course')
  expect(create).not.toHaveBeenCalled()
}, 30000)

it('fails closed when an existing content-addressed row is corrupted', async () => {
  const { storeOfficialCupCourses } = await import(compiled('cups/weeklyCupCourseStore'))
  const [id] = await storeOfficialCupCourses(config, [sampleId])
  const row = rows.get(id)
  if (!row) throw new Error('Missing stored course')
  rows.set(id, { ...row, content: 'corrupt' })
  await expect(storeOfficialCupCourses(config, [sampleId])).rejects.toThrow('Invalid stored Cup course')
}, 30000)
