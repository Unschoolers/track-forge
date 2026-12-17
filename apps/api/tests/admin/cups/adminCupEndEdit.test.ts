import { beforeEach, expect, it, vi } from 'vitest'
import { requireFixture } from '../../../../../tests/fixtures/requireFixture.js'
import { WEEKLY_CUP_START, weeklyCupId } from '../../../../../src/domain/race/cupLeaderboard.js'
import { newCupLifecycle, type CupLifecycle } from '../../../../../src/domain/race/cupLifecycle.js'
import { planEarlyCupAdvance } from '../../../../../src/domain/race/cupEarlyAdvance.js'
import { withVerifiedCalendarWriter } from '../../../src/cups/cupScoreWriter.js'
import { VERIFIED_CUP_SCORING, decodeWeeklyCupConfiguration } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../../src/cups/historicalCupManifest.js'
import { activeCupWeek, closedCupCandidateWeek, withEffectiveCupWindow, requireCupSettlementReady } from '../../../src/cups/cupEffectiveSchedule.js'
import { editActiveCupEnd } from '../../../src/admin/cups/adminCupEndEdit.js'
import { changeCupLifecycle, readCupLifecycle } from '../../../src/cups/cupLifecycleStore.js'
import { lockCupForResult, readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { requireCupCalendarRelease } from '../../../src/cups/cupPublicationRelease.js'
import { HttpError } from '../../../src/http/httpError.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'

vi.mock('../../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn(), changeCupLifecycle: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn(), lockCupForResult: vi.fn() }))
vi.mock('../../../src/cups/cupScoreWriter.js', () => ({ withVerifiedCalendarWriter: vi.fn() }))
vi.mock('../../../src/cups/cupPublicationRelease.js', () => ({ requireCupCalendarRelease: vi.fn() }))
const config = {} as ApiConfig
const cutoff = Date.parse('2026-11-30T01:00:00Z')
const end = Date.parse('2026-12-07T00:00:00Z')
const yellow = historicalCupManifest(weeklyCupId(cutoff))
const green = { ...historicalCupManifest(yellow.snapshot.week + 7), admission: 'locked' as const, _etag: 'green' }
const following = { ...historicalCupManifest(green.snapshot.week + 7), admission: 'open' as const, _etag: 'next' }
const plan = requireFixture(planEarlyCupAdvance(yellow, green, cutoff))
const command = { action: 'edit-end-date', confirmed: true, week: green.snapshot.week, revision: green.revision,
  expectedEnd: green.snapshot.endsAt, endsAt: end }
const selection = { schemaVersion: 1 as const, source: 'published' as const, snapshot: green.snapshot, revision: green.revision }
let authority: CupLifecycle

beforeEach(() => {
  vi.resetAllMocks()
  authority = { ...newCupLifecycle(WEEKLY_CUP_START), committed: { token: 'a'.repeat(32), plan, frozenTimes: [100] } }
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, week) => {
    if (week === WEEKLY_CUP_START) return { state: authority, etag: 'calendar' }
    if (week === yellow.snapshot.week) return { state: { ...newCupLifecycle(week), committed: {
      token: 'a'.repeat(32), plan, frozenTimes: [100] } }, etag: 'advance' }
    return undefined
  })
  vi.mocked(changeCupLifecycle).mockImplementation(async (_config, week, change) => {
    expect(week).toBe(WEEKLY_CUP_START)
    const next = change(authority)
    if (!next) throw new HttpError(409, 'Conflict')
    authority = next
    return next
  })
  vi.mocked(readCupManifest).mockImplementation(async (_config, week) =>
    week === green.snapshot.week ? green : week === following.snapshot.week ? following : undefined)
})

it('shortens the already active Cup to December 7 and advances subsequent identities and settlement at the new boundaries', async () => {
  const result = await editActiveCupEnd(config, command, () => cutoff + 1000)
  expect(result).toEqual({ week: green.snapshot.week, revision: green.revision, startsAt: cutoff, endsAt: end })
  expect(lockCupForResult).toHaveBeenCalledWith(config, green.snapshot.week, green.revision, cutoff + 1000)
  expect(await activeCupWeek(config, end - 1)).toBe(green.snapshot.week)
  expect(await activeCupWeek(config, end)).toBe(following.snapshot.week)
  expect(await activeCupWeek(config, end + 7 * 86400000)).toBe(following.snapshot.week + 7)
  const configured = await withEffectiveCupWindow(config, selection)
  expect(decodeWeeklyCupConfiguration(configured)).toEqual(configured)
  expect(configured).toMatchObject({ revision: green.revision, snapshot: green.snapshot,
    calendarAdjusted: true, effectiveWindow: { startsAt: cutoff, endsAt: end } })
  const future = await withEffectiveCupWindow(config, { ...selection, snapshot: following.snapshot, revision: following.revision })
  expect(decodeWeeklyCupConfiguration(future)?.effectiveWindow).toEqual({ startsAt: end, endsAt: end + 7 * 86400000 })
  expect(await closedCupCandidateWeek(config, end + 299999)).toBe(green.snapshot.week - 7)
  expect(await closedCupCandidateWeek(config, end + 300000)).toBe(green.snapshot.week)
  await expect(requireCupSettlementReady(config, selection, end + 299999)).rejects.toMatchObject({ status: 409 })
  await expect(requireCupSettlementReady(config, selection, end + 300000)).resolves.toBeUndefined()
  expect(await editActiveCupEnd(config, command, () => cutoff + 2000)).toEqual(result)
  expect(changeCupLifecycle).toHaveBeenCalledTimes(1)
})

it('rejects stale revisions, expired dates and missing successors before changing the calendar', async () => {
  await expect(editActiveCupEnd(config, { ...command, revision: 'b'.repeat(64) }, () => cutoff + 1000)).rejects.toMatchObject({ status: 409 })
  await expect(editActiveCupEnd(config, { ...command, endsAt: cutoff }, () => cutoff + 1000)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readCupManifest).mockImplementation(async (_config, week) => week === green.snapshot.week ? green : undefined)
  await expect(editActiveCupEnd(config, command, () => cutoff + 1000)).rejects.toMatchObject({ status: 409 })
  expect(changeCupLifecycle).not.toHaveBeenCalled()
  expect(authority.calendarAdjustments).toBeUndefined()
})

it('rejects an incompatible release before locking the active Cup or writing calendar metadata', async () => {
  vi.mocked(requireCupCalendarRelease).mockImplementationOnce(() => { throw new HttpError(409, 'Incompatible release') })
  await expect(editActiveCupEnd(config, command, () => cutoff + 1000)).rejects.toMatchObject({ status: 409 })
  expect(lockCupForResult).not.toHaveBeenCalled()
  expect(changeCupLifecycle).not.toHaveBeenCalled()
})


it('holds the verified admission gate across the calendar edit and recovers its exact lost acknowledgement', async () => {
  const verifiedSnapshot = { ...green.snapshot, scoring: VERIFIED_CUP_SCORING }
  const verified = { ...green, snapshot: verifiedSnapshot, revision: cupSnapshotRevision(verifiedSnapshot) }
  const verifiedPlan = requireFixture(planEarlyCupAdvance(yellow, verified, cutoff))
  authority = { ...authority, committed: { token: 'a'.repeat(32), plan: verifiedPlan, frozenTimes: [100] } }
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, week) => {
    if (week === WEEKLY_CUP_START) return { state: authority, etag: 'calendar' }
    if (week === yellow.snapshot.week) return { state: { ...newCupLifecycle(week), committed: {
      token: 'a'.repeat(32), plan: verifiedPlan, frozenTimes: [100] } }, etag: 'advance' }
    return undefined
  })
  vi.mocked(readCupManifest).mockImplementation(async (_config, week) =>
    week === verified.snapshot.week ? verified : week === following.snapshot.week ? following : undefined)
  let held = false
  vi.mocked(withVerifiedCalendarWriter).mockImplementation(async (_config, week, operation) => {
    expect(week).toBe(verified.snapshot.week)
    held = true
    try { return await operation(action => action()) } finally { held = false }
  })
  vi.mocked(changeCupLifecycle).mockImplementationOnce(async (_config, week, change) => {
    expect(held).toBe(true)
    expect(week).toBe(WEEKLY_CUP_START)
    authority = requireFixture(change(authority))
    throw new Error('Lost calendar acknowledgement')
  })
  await expect(editActiveCupEnd(config, { ...command, revision: verified.revision }, () => cutoff + 1000))
    .resolves.toMatchObject({ revision: verified.revision, endsAt: end })
  expect(held).toBe(false)
  expect(await activeCupWeek(config, end)).toBe(following.snapshot.week)
})
