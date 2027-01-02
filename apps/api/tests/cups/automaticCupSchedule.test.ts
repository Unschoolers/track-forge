import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { archiveClosedLegacyCup, createFutureCupManifest, readCupManifest, type CupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { initializeAutomaticCup, maintainAutomaticCups } from '../../src/cups/automaticCupSchedule.js'
import { automaticCupScheduleTimer, verifiedCupFallbackTimer } from '../../src/cups/automaticCupScheduleTimer.js'
import { archiveLegacyCupClosure } from '../../src/cups/legacyCupClosure.js'
import { getConfig, type ApiConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'
import type { InvocationContext, Timer } from '@azure/functions'

vi.mock('../../src/cups/cupPartitionCalendar.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupPartitionCalendar.js')>(),
  partitionedNaturalWeekAt: vi.fn(async () => undefined),
}))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { timer: vi.fn() } }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ archiveClosedLegacyCup: vi.fn(), createFutureCupManifest: vi.fn(), readCupManifest: vi.fn() }))
const config = {} as ApiConfig
const current = WEEKLY_CUP_START
const now = current * 86400000 + 1000
const next = current + 7
const forecast = weeklyCup(next)
const policy = { github: '4031.1', play: '1250600' }
const confirmation = { week: next, confirmed: cupSnapshotRevision(forecast), releasePolicy: policy, releaseVerified: true }
type Row = CupManifest & { _etag: string }
const rows = new Map<number, Row>()
function row(week: number, title?: string): Row {
  const snapshot = { ...weeklyCup(week), ...(title ? { title } : {}) }
  return { ...historicalCupManifest(week), admission: 'open', snapshot, revision: cupSnapshotRevision(snapshot), _etag: '1' }
}
beforeEach(() => {
  rows.clear()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', policy.github)
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', policy.play)
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(readCupManifest).mockImplementation(async (_config, week) => rows.get(week))
  vi.mocked(archiveClosedLegacyCup).mockImplementation(async (_config, week) => {
    const result = { ...historicalCupManifest(week), _etag: '1' }
    rows.set(week, result)
    return result
  })
  vi.mocked(createFutureCupManifest).mockImplementation(async (_config, snapshot) => {
    if (rows.has(snapshot.week)) throw new HttpError(409, 'Cup already exists.')
    const result = row(snapshot.week)
    rows.set(snapshot.week, result)
    return result
  })
})
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks() })

it('does not start managing the calendar before an explicit owner initialization', async () => {
  expect(await maintainAutomaticCups(config, () => now)).toBe(0)
  expect(createFutureCupManifest).not.toHaveBeenCalled()
  await expect(initializeAutomaticCup(config, { ...confirmation, releaseVerified: false }, now)).rejects.toMatchObject({ status: 409 })
  await expect(initializeAutomaticCup(config, { ...confirmation, week: current }, now)).rejects.toMatchObject({ status: 409 })
  await expect(initializeAutomaticCup(config, { ...confirmation, confirmed: 'a'.repeat(64) }, now)).rejects.toMatchObject({ status: 409 })
  expect(rows.size).toBe(0)
  const created = vi.fn()
  expect(await initializeAutomaticCup(config, confirmation, now, created)).toMatchObject({ snapshot: forecast, admission: 'open' })
  await initializeAutomaticCup(config, confirmation, now, created)
  expect(created).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ snapshot: forecast, admission: 'open' }))
  expect(rows.has(current)).toBe(false)
})

it('keeps two future weeks populated and preserves any owner-selected Cup', async () => {
  rows.set(current, { ...row(current), admission: 'locked' })
  const selected = row(next, 'Owner Cup')
  rows.set(next, selected)
  expect(await maintainAutomaticCups(config, () => now)).toBe(2)
  expect(rows.get(next)).toEqual(selected)
  expect(rows.get(next + 7)?.snapshot).toEqual(weeklyCup(next + 7))
  expect(createFutureCupManifest).toHaveBeenCalledTimes(1)
  await maintainAutomaticCups(config, () => now)
  expect(createFutureCupManifest).toHaveBeenCalledTimes(1)
})

it('continues from a pre-created next week without materializing an absent active legacy Cup', async () => {
  rows.set(next, row(next))
  expect(await maintainAutomaticCups(config, () => now)).toBe(2)
  expect(rows.has(current)).toBe(false)
  expect(rows.has(next + 7)).toBe(true)
})

it('preserves a competing publication and propagates errors when no winner exists', async () => {
  rows.set(current, row(current))
  const selected = row(next, 'Concurrent publication')
  vi.mocked(createFutureCupManifest).mockImplementationOnce(async () => {
    rows.set(next, selected)
    throw new HttpError(409, 'Cup already exists.')
  })
  await maintainAutomaticCups(config, () => now)
  expect(rows.get(next)).toEqual(selected)
  await expect(initializeAutomaticCup(config, confirmation, now)).rejects.toMatchObject({ status: 409 })
  rows.delete(next + 7)
  vi.mocked(createFutureCupManifest).mockRejectedValueOnce(new Error('Storage unavailable'))
  await expect(maintainAutomaticCups(config, () => now)).rejects.toThrow('Storage unavailable')
})

it('never initializes a week near or after its start', async () => {
  const close = forecast.startsAt - 1000
  rows.set(current, row(current))
  await expect(initializeAutomaticCup(config, confirmation, close)).rejects.toMatchObject({ status: 409 })
  await maintainAutomaticCups(config, () => close)
  expect(rows.has(next)).toBe(false)
  expect(rows.has(next + 7)).toBe(true)
})

it('does not access storage from the timer before the GitHub client floor is enforced', async () => {
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '')
  await automaticCupScheduleTimer({} as Timer, { log: vi.fn() } as unknown as InvocationContext)
  expect(getConfig).not.toHaveBeenCalled()
  expect(readCupManifest).not.toHaveBeenCalled()
})

it('does not touch dedicated storage without the verified racing release floor', async () => {
  vi.stubEnv('TRACKFORGE_CUP_VERIFIED_GITHUB_BUILD', '')
  await verifiedCupFallbackTimer({} as Timer, { log: vi.fn() } as unknown as InvocationContext)
  expect(getConfig).not.toHaveBeenCalled()
})

it('initializes a GitHub-only schedule without requiring a Play release', async () => {
  vi.stubEnv('TRACKFORGE_MIN_PLAY_VERSION_CODE', '')
  const githubOnly = { ...confirmation, releasePolicy: { github: policy.github, play: null } }
  expect(await initializeAutomaticCup(config, githubOnly, now)).toMatchObject({ snapshot: forecast, admission: 'open' })
  expect(rows.has(current)).toBe(false)
})

it('archives the final legacy gap after rollover and never changes the current or managed weeks', async () => {
  const previous = WEEKLY_CUP_START + 7
  const finalLegacy = previous + 7
  const firstManaged = finalLegacy + 7
  rows.set(WEEKLY_CUP_START, { ...historicalCupManifest(WEEKLY_CUP_START), _etag: '1' })
  rows.set(previous, { ...historicalCupManifest(previous), _etag: '1' })
  rows.set(firstManaged, row(firstManaged, 'Custom Cup'))
  await archiveLegacyCupClosure(config, finalLegacy * 86400000)
  expect(archiveClosedLegacyCup).not.toHaveBeenCalled()
  await archiveLegacyCupClosure(config, firstManaged * 86400000)
  expect(archiveClosedLegacyCup).toHaveBeenCalledExactlyOnceWith(config, finalLegacy, firstManaged * 86400000)
  expect(rows.get(finalLegacy)).toMatchObject(historicalCupManifest(finalLegacy))
  const selected = rows.get(firstManaged)
  await archiveLegacyCupClosure(config, (firstManaged + 7) * 86400000)
  expect(archiveClosedLegacyCup).toHaveBeenCalledTimes(1)
  expect(rows.get(firstManaged)).toEqual(selected)
  expect(rows.has(firstManaged + 7)).toBe(false)
})

it('never initializes or recreates old-store weeks at the partition cutover', async () => {
  const first = FIRST_PARTITIONED_CUP_WEEK
  const lastLegacy = first - 7
  const time = lastLegacy * 86400000 + 1000
  rows.set(lastLegacy, row(lastLegacy))
  rows.set(first, row(first))
  expect(await maintainAutomaticCups(config, () => time)).toBe(0)
  await expect(initializeAutomaticCup(config, { ...confirmation, week: first,
    confirmed: cupSnapshotRevision(weeklyCup(first)) }, time)).rejects.toMatchObject({ status: 409 })
  rows.delete(first)
  expect(await maintainAutomaticCups(config, () => time)).toBe(0)
  expect(await maintainAutomaticCups(config, () => first * 86400000)).toBe(0)
  expect(createFutureCupManifest).not.toHaveBeenCalled()
})
