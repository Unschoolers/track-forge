import { beforeEach, expect, it, vi } from 'vitest'
import { digest } from '../../src/tracks/trackBackup.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { createCupRepository, type CupRepository, type CupWrite } from '../../src/cups/cupPartitionRepository.js'
import { readPartitionedCupGate, commitPartitionedCupMutation, type ObservedCupGate } from '../../src/cups/cupPartitionSchedule.js'
import { requireOpenGate, partitionSelection, partitionSelectionWithReward } from '../../src/cups/cupPartitionParticipant.js'
import { preparePartitionedHandoff, recoverPartitionedHandoff } from '../../src/cups/cupPartitionHandoff.js'
import { naturalPartitionedWindow, partitionedNaturalWeekAt, projectedPartitionedWindow, requireNaturalPublicationWindow } from '../../src/cups/cupPartitionCalendar.js'
import { activeCupWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { finalizePartitionedCup } from '../../src/cups/cupPartitionClosure.js'
import { maintainVerifiedCupFallback } from '../../src/cups/automaticVerifiedCup.js'
import { readAdminCupCalendar } from '../../src/admin/cups/adminCupCalendarRoutes.js'
import { decodeAdminCupCalendar } from '../../../../src/domain/race/adminCupCalendar.js'
import { cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { storeOfficialCupCourses } from '../../src/cups/weeklyCupCourseStore.js'
import { cupTunedReleasePolicy, cupVerifiedReleasePolicy } from '../../src/cups/cupPublicationRelease.js'
import { checkDedicatedCupStorage } from '../../src/cups/cupStorageReadiness.js'
import { FIRST_PARTITIONED_CUP_WEEK, cupPartitionId } from '../../src/cups/cupStorageLocation.js'
import { reschedulePublishedCup } from '../../src/admin/cups/adminPartitionedCupReschedule.js'
import { CUP_SCHEDULE_LOCK_ID, readCupScheduleTail, withCupScheduleLock } from '../../src/cups/cupScheduleLock.js'
import { executePartitionedCupAdvance, previewPartitionedCupAdvance } from '../../src/admin/cups/adminPartitionedCupAdvance.js'
import { editPartitionedCupEnd } from '../../src/admin/cups/adminPartitionedCupEnd.js'
import { publishedSeasons } from '../../src/admin/seasons/registry.js'
import { openManifest, type CupManifest } from '../../src/cups/cupManifestRecord.js'
import { newSeason, winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { newCupLifecycle, reserveCupProofWriter, decodeAdminEarlyAdvance, decodeEarlyAdvance } from '../../../../src/domain/race/cupLifecycle.js'
import { weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { TUNED_CUP_SCORING, VERIFIED_CUP_SCORING, decodeWeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'

vi.mock('../../src/admin/seasons/registry.js', () => ({ publishedSeasons: vi.fn() }))
vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: vi.fn() }))
vi.mock('../../src/cups/cupPublicationRelease.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupPublicationRelease.js')>(),
  requireCupCalendarRelease: vi.fn(), requireCupShiftedAdvanceRelease: vi.fn(),
  cupShiftedAdvanceReleasePolicy: () => ({ github: '5000.1', play: null }),
  cupVerifiedReleasePolicy: vi.fn(() => ({ github: '5000.1', play: null })),
  cupTunedReleasePolicy: vi.fn(() => ({ github: '5000.1', play: null })),
  cupPublicationReleasePolicy: () => ({ github: '5000.1', play: null }),
}))
vi.mock('../../src/cups/weeklyCupCourseStore.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/weeklyCupCourseStore.js')>(),
  storeOfficialCupCourses: vi.fn(),
}))
vi.mock('../../src/cups/cupStorageReadiness.js', () => ({ checkDedicatedCupStorage: vi.fn() }))

const config = {} as ApiConfig
const week = FIRST_PARTITIONED_CUP_WEEK
const nextWeek = week + 7
const currentWindow = naturalPartitionedWindow(week)
const successorWindow = naturalPartitionedWindow(nextWeek)
const cutoff = currentWindow.endsAt - 86_400_000
const now = cutoff - 600_000
type Row = { id: string; kind: string; _etag: string }
const partitions = new Map<number, Map<string, Row>>()
let version = 0
let fault: { week: number; afterCommit: boolean } | undefined

function partition(week: number) {
  return requireFixture(partitions.get(week))
}

function repository(week: number): CupRepository {
  return {
    async read<T extends { id: string; kind: string }>(id: string) {
      const row = partitions.get(week)?.get(id)
      return row ? { document: structuredClone(row) as unknown as T, etag: row._etag, sessionToken: String(version) } : undefined
    },
    queryIterator: vi.fn(),
    query: vi.fn(),
    async commit(writes: readonly CupWrite[]) {
      const rows = partition(week)
      if (writes.some(write => write.kind === 'create' ? rows.has(write.document.id) :
        write.kind === 'replace' ? rows.get(write.document.id)?._etag !== write.etag :
        write.kind === 'delete' ? rows.get(write.id)?._etag !== write.etag : true)) return false
      const failure = fault?.week === week ? fault : undefined
      if (failure) {
        fault = undefined
        if (!failure.afterCommit) throw new Error('Synthetic transport failure')
      }
      for (const write of writes) {
        if (write.kind === 'delete') rows.delete(write.id)
        else if (write.kind === 'replace' || write.kind === 'create')
          rows.set(write.document.id, { ...structuredClone(write.document), _etag: String(++version) })
        else throw new Error('Unexpected handoff write')
      }
      if (failure) throw new Error('Synthetic lost acknowledgement')
      return true
    },
  }
}

function seed(week: number) {
  const manifest = openManifest({ ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }, true)
  const document: ObservedCupGate['document'] = {
    id: 'lifecycle-v1', kind: 'weekly-cup-lifecycle', schemaVersion: 1, ttl: -1, cupId: cupPartitionId(week),
    revision: manifest.revision, effectiveWindow: naturalPartitionedWindow(week), state: newCupLifecycle(week),
  }
  partitions.set(week, new Map<string, Row>([
    ['manifest', { ...manifest, _etag: String(++version) }],
    [document.id, { ...document, _etag: String(++version) }],
  ]))
  return manifest.revision
}

let command: Parameters<typeof preparePartitionedHandoff>[1]
beforeEach(() => {
  vi.resetAllMocks()
  partitions.clear()
  version = 0
  fault = undefined
  const revision = seed(week), nextRevision = seed(nextWeek)
  command = { week, revision, nextRevision, cutoff, originalEnd: currentWindow.endsAt }
  vi.mocked(publishedSeasons).mockResolvedValue([])
  vi.mocked(createCupRepository).mockImplementation((_config, id) => repository(id))
  vi.mocked(checkDedicatedCupStorage).mockResolvedValue(true)
  vi.mocked(storeOfficialCupCourses).mockImplementation(async (_config, ids) =>
    ids.map(id => `official-event-${digest(id)}`))
})

async function gate(week: number) {
  return requireFixture(await readPartitionedCupGate(repository(week), week))
}

async function commitTail(week: number, endsAt = naturalPartitionedWindow(week).endsAt) {
  await withCupScheduleLock(config, { action: 'publish', week }, async (_mark, guard) => {
    guard.setTail({ week, endsAt })
  })
}

function useOnlyCurrentCup() {
  partitions.set(nextWeek, new Map())
}

it('shortens only the predecessor and preserves accepted reservations and the successor end', async () => {
  const before = await gate(week)
  const proof = { userId: '111', jobId: 'a'.repeat(64), revision: command.revision, fingerprint: 'b'.repeat(64), receivedAt: now - 1 }
  const state = requireFixture(reserveCupProofWriter(before.document.state, 'c'.repeat(32), proof,
    { week, revision: command.revision, endsAt: currentWindow.endsAt }, now - 1))
  await expect(commitPartitionedCupMutation(repository(week), before, state, [])).resolves.toBe(true)
  const stale = await gate(week)
  await expect(preparePartitionedHandoff(config, command, () => now)).resolves.toEqual(command)
  const previous = await gate(week), successor = await gate(nextWeek)
  expect(previous.document).toMatchObject({ outgoingHandoff: command, handoffAcknowledged: true,
    effectiveWindow: { ...currentWindow, endsAt: cutoff }, state })
  expect(successor.document).toMatchObject({ incomingHandoff: command, effectiveWindow: { ...successorWindow, startsAt: cutoff } })
  expect(() => requireOpenGate(previous, cutoff - 1)).not.toThrow()
  expect(() => requireOpenGate(previous, cutoff)).toThrow('not active')
  expect(() => requireOpenGate(successor, cutoff - 1)).toThrow('not active')
  expect(() => requireOpenGate(successor, cutoff)).not.toThrow()
  await expect(commitPartitionedCupMutation(repository(week), stale, stale.document.state, [])).resolves.toBe(false)
  await expect(partitionedNaturalWeekAt(config, cutoff - 1)).resolves.toBe(week)
  await expect(partitionedNaturalWeekAt(config, cutoff)).resolves.toBe(nextWeek)
  await expect(partitionedNaturalWeekAt(config, currentWindow.endsAt)).resolves.toBe(nextWeek)
})

it('recovers a lost predecessor acknowledgement without opening overlapping admissions', async () => {
  fault = { week, afterCommit: true }
  await expect(preparePartitionedHandoff(config, command, () => now)).rejects.toThrow('lost acknowledgement')
  const previous = await gate(week), successor = await gate(nextWeek)
  expect(previous.document.outgoingHandoff).toEqual(command)
  expect(previous.document.handoffAcknowledged).toBeUndefined()
  expect(successor.document.effectiveWindow).toEqual(successorWindow)
  expect(() => requireOpenGate(previous, cutoff)).toThrow('not active')
  expect(() => requireOpenGate(successor, cutoff)).toThrow('not active')
  await recoverPartitionedHandoff(config, week)
  expect((await gate(nextWeek)).document.incomingHandoff).toEqual(command)
  expect((await gate(week)).document.handoffAcknowledged).toBe(true)
  await expect(preparePartitionedHandoff(config, command, () => cutoff + 1000)).resolves.toEqual(command)
})

it('recovers a lost successor acknowledgement and rejects a different cutoff', async () => {
  fault = { week: nextWeek, afterCommit: true }
  await expect(preparePartitionedHandoff(config, command, () => now)).rejects.toThrow('lost acknowledgement')
  expect((await gate(nextWeek)).document.incomingHandoff).toEqual(command)
  expect((await gate(week)).document.handoffAcknowledged).toBeUndefined()
  await expect(preparePartitionedHandoff(config, { ...command, cutoff: cutoff - 86_400_000 }, () => now)).rejects.toMatchObject({ status: 409 })
  await recoverPartitionedHandoff(config, week)
  expect((await gate(week)).document.handoffAcknowledged).toBe(true)
})

it('does not change either gate on a stale revision or insufficient cutoff buffer', async () => {
  await expect(preparePartitionedHandoff(config, { ...command, nextRevision: 'd'.repeat(64) }, () => now)).rejects.toMatchObject({ status: 409 })
  await expect(preparePartitionedHandoff(config, command, () => cutoff - 300_000)).rejects.toMatchObject({ status: 409 })
  expect((await gate(week)).document.effectiveWindow).toEqual(currentWindow)
  expect((await gate(nextWeek)).document.effectiveWindow).toEqual(successorWindow)
})

it('does not authorize the successor when the predecessor write never committed', async () => {
  fault = { week, afterCommit: false }
  await expect(preparePartitionedHandoff(config, command, () => now)).rejects.toThrow('transport failure')
  await recoverPartitionedHandoff(config, week)
  expect((await gate(week)).document.effectiveWindow).toEqual(currentWindow)
  expect((await gate(nextWeek)).document.incomingHandoff).toBeUndefined()
  await expect(preparePartitionedHandoff(config, command, () => now)).resolves.toEqual(command)
})

it('resumes a successor transport failure from the irreversible predecessor cutoff', async () => {
  fault = { week: nextWeek, afterCommit: false }
  await expect(preparePartitionedHandoff(config, command, () => now)).rejects.toThrow('transport failure')
  expect((await gate(week)).document.effectiveWindow.endsAt).toBe(cutoff)
  expect((await gate(nextWeek)).document.effectiveWindow).toEqual(successorWindow)
  await recoverPartitionedHandoff(config, week)
  expect((await gate(nextWeek)).document.effectiveWindow.startsAt).toBe(cutoff)
  expect((await gate(week)).document.handoffAcknowledged).toBe(true)
})

it('cascades a shorter current Cup through every selected successor and future forecasts', async () => {
  const thirdWeek = nextWeek + 7
  seed(thirdWeek)
  const originalThird = naturalPartitionedWindow(thirdWeek)
  const shift = { ...command, cascade: true as const }
  await expect(preparePartitionedHandoff(config, shift, () => now)).resolves.toEqual(shift)
  expect((await gate(nextWeek)).document.effectiveWindow).toEqual({ startsAt: cutoff, endsAt: cutoff + 7 * 86_400_000 })
  expect((await gate(thirdWeek)).document.effectiveWindow).toEqual({
    startsAt: originalThird.startsAt - 86_400_000, endsAt: originalThird.endsAt - 86_400_000,
  })
  await expect(partitionedNaturalWeekAt(config, cutoff)).resolves.toBe(nextWeek)
  await expect(partitionedNaturalWeekAt(config, cutoff + 7 * 86_400_000)).resolves.toBe(thirdWeek)
  await expect(partitionedNaturalWeekAt(config, cutoff + 14 * 86_400_000)).resolves.toBe(thirdWeek + 7)
})

it('recovers a partial cascade without overlapping adjacent admission windows', async () => {
  const thirdWeek = nextWeek + 7
  seed(thirdWeek)
  fault = { week: thirdWeek, afterCommit: false }
  const shift = { ...command, cascade: true as const }
  await expect(preparePartitionedHandoff(config, shift, () => now)).rejects.toThrow('transport failure')
  const second = await gate(nextWeek), third = await gate(thirdWeek)
  const boundary = second.document.effectiveWindow.endsAt
  expect(() => requireOpenGate(second, boundary)).toThrow('not active')
  expect(() => requireOpenGate(third, boundary)).toThrow('not active')
  await recoverPartitionedHandoff(config, week, () => now)
  expect((await gate(thirdWeek)).document.effectiveWindow.startsAt).toBe(boundary)
  expect((await gate(week)).document.handoffAcknowledged).toBe(true)
})

it('projects unpublished weeks and exposes the exact admin end-date acknowledgement', async () => {
  const result = await editPartitionedCupEnd(config, { week, revision: command.revision,
    expectedEnd: command.originalEnd, endsAt: cutoff }, () => now)
  expect(result).toEqual({ week, revision: command.revision, startsAt: currentWindow.startsAt, endsAt: cutoff })
  await expect(projectedPartitionedWindow(config, nextWeek + 7)).resolves.toEqual({
    startsAt: cutoff + 7 * 86_400_000, endsAt: cutoff + 14 * 86_400_000,
  })
  await expect(editPartitionedCupEnd(config, { week, revision: command.revision, expectedEnd: command.originalEnd,
    endsAt: cutoff }, () => cutoff + 1000)).resolves.toEqual(result)
})

it('allows another active Cup to shorten only after the originating cascade is acknowledged', async () => {
  const thirdWeek = nextWeek + 7
  const thirdRevision = seed(thirdWeek)
  fault = { week: thirdWeek, afterCommit: false }
  const firstShift = { ...command, cascade: true as const }
  await expect(preparePartitionedHandoff(config, firstShift, () => now)).rejects.toThrow('transport failure')
  const secondShift = { week: nextWeek, revision: command.nextRevision, nextRevision: thirdRevision,
    cutoff: cutoff + 6 * 86_400_000, originalEnd: cutoff + 7 * 86_400_000, cascade: true as const }
  await expect(preparePartitionedHandoff(config, secondShift, () => cutoff + 1000)).rejects.toThrow('still recovering')
  await recoverPartitionedHandoff(config, week, () => now)
  await expect(preparePartitionedHandoff(config, secondShift, () => cutoff + 1000)).resolves.toEqual(secondShift)
  expect((await gate(thirdWeek)).document.effectiveWindow).toEqual({
    startsAt: secondShift.cutoff, endsAt: secondShift.cutoff + 7 * 86_400_000,
  })
})

it('advances immediately at the server cutoff and shifts every later Cup by the exact duration', async () => {
  const thirdWeek = nextWeek + 7
  seed(thirdWeek)
  const clock = () => now + 1234
  const expected = { week, previousRevision: command.revision, nextRevision: command.nextRevision }
  const preview = await previewPartitionedCupAdvance(config, week, clock())
  expect(preview.ready).toBe(true)
  expect(decodeAdminEarlyAdvance(preview.plan, week)).toEqual(preview.plan)
  expect(decodeEarlyAdvance(preview.plan, week)).toBeUndefined()
  const result = await executePartitionedCupAdvance(config, expected, {}, clock)
  expect(result.previous.endsAt).toBe(clock() + 1)
  expect(result.next.endsAt - result.next.startsAt).toBe(7 * 86_400_000)
  const successor = await gate(nextWeek)
  const selection = await partitionSelection(repository(nextWeek), successor)
  expect(decodeWeeklyCupConfiguration(selection)).toEqual(selection)
  const previous = await gate(week)
  expect(() => requireOpenGate(previous, result.previous.endsAt)).toThrow('not active')
  expect(() => requireOpenGate(successor, result.next.startsAt)).not.toThrow()
  expect((await gate(thirdWeek)).document.effectiveWindow.startsAt).toBe(result.next.endsAt)
  await expect(executePartitionedCupAdvance(config, expected, {}, () => clock() + 1000)).resolves.toEqual(result)
})

it('moves a published future Cup earlier without changing current Cup or certified revisions', async () => {
  const thirdWeek = nextWeek + 7
  const thirdRevision = seed(thirdWeek)
  const fourthWeek = thirdWeek + 7
  seed(fourthWeek)
  const originalThird = naturalPartitionedWindow(thirdWeek)
  const current = await gate(week)
  await withCupScheduleLock(config, { action: 'publish', week: fourthWeek }, async (_mark, guard) => {
    guard.setTail({ week: fourthWeek, endsAt: naturalPartitionedWindow(fourthWeek).endsAt })
  })
  const body = { action: 'reschedule-published', confirmed: true, week: thirdWeek, revision: thirdRevision,
    precedingRevision: command.nextRevision, expectedStart: originalThird.startsAt, startsAt: originalThird.startsAt - 86_400_000 }
  await expect(reschedulePublishedCup(config, body, () => now)).resolves.toEqual({
    week: thirdWeek, revision: thirdRevision, startsAt: body.startsAt,
  })
  expect((await gate(week)).document).toEqual(current.document)
  expect((await gate(thirdWeek)).document).toMatchObject({ revision: thirdRevision,
    effectiveWindow: { startsAt: body.startsAt, endsAt: body.startsAt + 7 * 86_400_000 } })
  expect((await gate(fourthWeek)).document.effectiveWindow.startsAt).toBe(body.startsAt + 7 * 86_400_000)
})
it('rejects rescheduling the immediate successor through the future-only action', async () => {
  await withCupScheduleLock(config, { action: 'publish', week: nextWeek }, async (_mark, guard) => {
    guard.setTail({ week: nextWeek, endsAt: successorWindow.endsAt })
  })
  const body = { action: 'reschedule-published', confirmed: true, week: nextWeek, revision: command.nextRevision,
    precedingRevision: command.revision, expectedStart: successorWindow.startsAt, startsAt: cutoff }
  await expect(reschedulePublishedCup(config, body, () => now)).rejects.toMatchObject({ status: 409 })
  expect((await gate(week)).document.effectiveWindow).toEqual(currentWindow)
})

function releasedSeason() {
  const first = requireFixture(winterSeason.weeks.at(-1)) + 7
  return { ...newSeason('76b298c4-39f0-4137-95ad-341d5ab671f4'), title: 'Spring Cup',
    startsAt: naturalPartitionedWindow(first).startsAt, endsAt: naturalPartitionedWindow(first + 14).endsAt,
    weeks: [first, first + 7, first + 14] }
}

it('protects future season forecasts from advances, end edits and reschedules under the scheduling lock', async () => {
  const thirdWeek = nextWeek + 7
  const thirdRevision = seed(thirdWeek)
  const third = await gate(thirdWeek)
  const { startsAt, endsAt } = third.document.effectiveWindow
  await commitTail(thirdWeek, endsAt)
  vi.mocked(publishedSeasons).mockResolvedValue([releasedSeason()])
  const blocked = { status: 409, message: expect.stringContaining('Spring Cup') }
  await expect(previewPartitionedCupAdvance(config, week, now)).rejects.toMatchObject(blocked)
  await expect(executePartitionedCupAdvance(config, { week, previousRevision: command.revision,
    nextRevision: command.nextRevision }, {}, () => now)).rejects.toMatchObject(blocked)
  await expect(editPartitionedCupEnd(config, { week, revision: command.revision,
    expectedEnd: command.originalEnd, endsAt: cutoff }, () => now)).rejects.toMatchObject(blocked)
  await expect(reschedulePublishedCup(config, { action: 'reschedule-published', confirmed: true, week: thirdWeek,
    revision: thirdRevision, precedingRevision: command.nextRevision, expectedStart: startsAt, startsAt: startsAt - 86_400_000 },
  () => now)).rejects.toMatchObject(blocked)
  expect(vi.mocked(publishedSeasons).mock.calls).toEqual([[config, undefined], [config, 'current'], [config, 'current'], [config, 'current']])
  expect((await gate(week)).document.effectiveWindow).toEqual(currentWindow)
  expect((await gate(thirdWeek)).document).toEqual(third.document)
})

it('keeps committed retries available when a later season reserves the updated calendar', async () => {
  const confirmed = { week, revision: command.revision, expectedEnd: command.originalEnd, endsAt: cutoff }
  const first = await editPartitionedCupEnd(config, confirmed, () => now)
  vi.mocked(publishedSeasons).mockResolvedValue([releasedSeason()])
  await expect(editPartitionedCupEnd(config, confirmed, () => cutoff + 1000)).resolves.toEqual(first)
})

it('publishes the missing Blue successor before Red closes and exposes the next unpublished slot', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  const boundary = currentWindow.endsAt
  expect((await partitionSelection(repository(week), await gate(week))).snapshot.car).toBe('red')
  await expect(maintainVerifiedCupFallback(config, () => boundary - 300_001)).resolves.toBeUndefined()
  expect(partition(nextWeek).size).toBe(0)
  await expect(maintainVerifiedCupFallback(config, () => boundary - 240_000)).resolves.toBe(nextWeek)

  const selected = await gate(nextWeek)
  const { configuration, manifest: { racerReward } } = await partitionSelectionWithReward(repository(nextWeek), selected)
  expect(configuration.snapshot).toMatchObject({ week: nextWeek, car: 'blue', scoring: TUNED_CUP_SCORING, timing: 'microseconds' })
  expect(configuration.snapshot.trackIds.every(id => /^official-event-[a-f0-9]{64}$/.test(id))).toBe(true)
  expect(configuration.snapshot.extraReward).toBeUndefined()
  expect(configuration.rewardOverride).toBeUndefined()
  expect(racerReward).toBeUndefined()
  expect(selected.document).toMatchObject({ revision: cupSnapshotRevision(configuration.snapshot),
    effectiveWindow: successorWindow, state: newCupLifecycle(nextWeek) })
  expect(await repository(nextWeek).read(`revision:${configuration.revision}`)).toBeDefined()
  expect((await repository(week).read(CUP_SCHEDULE_LOCK_ID))?.document).toMatchObject({
    tail: { week: nextWeek, endsAt: successorWindow.endsAt },
  })
  await expect(activeCupWeek(config, boundary - 1)).resolves.toBe(week)
  await expect(activeCupWeek(config, boundary)).resolves.toBe(nextWeek)
  await expect(maintainVerifiedCupFallback(config, () => boundary)).resolves.toBeUndefined()
  expect(vi.mocked(storeOfficialCupCourses)).toHaveBeenCalledTimes(1)

  const calendar = requireFixture(decodeAdminCupCalendar(await readAdminCupCalendar(config, boundary)))
  expect(calendar.currentWeek).toBe(nextWeek)
  expect(calendar.slots[0]).toMatchObject({ admission: 'locked', racerEditAvailable: true, configuration: { revision: configuration.revision } })
  expect(calendar.slots[0]?.rewardEditAvailable).toBeUndefined()
  expect(calendar.previousSlot).toMatchObject({ admission: 'closed', racerEditAvailable: true, configuration: { snapshot: { week } } })
  expect(calendar.previousSlot?.racerReward).toBeUndefined()
  expect(calendar.slots[1]).toMatchObject({ admission: 'unpublished', configuration: { snapshot: { week: nextWeek + 7 } } })
  expect(calendar.slots.at(-1)).toMatchObject({ admission: 'unpublished',
    configuration: { snapshot: { week: nextWeek + 7 * (calendar.slots.length - 1) } } })
  await expect(requireNaturalPublicationWindow(config, nextWeek + 7, boundary)).resolves.toEqual(naturalPartitionedWindow(nextWeek + 7))
})

it('exposes the most recently finished custom Cup separately and reports the distribution lock', async () => {
  const store = repository(week)
  const stored = requireFixture(await store.read<CupManifest>('manifest'))
  const racerReward = { id: 'champion', label: 'Champion', revision: 'a'.repeat(64), avatar: { car: 'red', rarity: 'Common' } } as const
  const pending: CupManifest = { ...stored.document, racerReward, racerAwardDistribution: 'pending' }
  await store.commit([{ kind: 'replace', document: pending, etag: stored.etag }])
  const boundary = currentWindow.endsAt
  const calendar = requireFixture(decodeAdminCupCalendar(await readAdminCupCalendar(config, boundary)))
  expect(calendar.currentWeek).toBe(nextWeek)
  expect(calendar.slots).toHaveLength(8)
  expect(calendar.previousSlot).toMatchObject({ admission: 'closed', racerReward, legendaryArtworkEditAvailable: true, racerEditAvailable: true,
    configuration: { snapshot: { week } } })
  const claimed: CupManifest = { ...pending, racerAwardDistribution: 'started' }
  const updated = requireFixture(await store.read<CupManifest>('manifest'))
  await store.commit([{ kind: 'replace', document: claimed, etag: updated.etag }])
  const locked = requireFixture(decodeAdminCupCalendar(await readAdminCupCalendar(config, boundary)))
  expect(locked.previousSlot?.racerEditAvailable).toBeUndefined()
  expect(locked.previousSlot?.racerEditUnavailableReason).toMatch(/distribution has started/)
  expect(locked.previousSlot?.legendaryArtworkEditAvailable).toBeUndefined()
  expect(locked.previousSlot?.legendaryArtworkEditUnavailableReason).toMatch(/distribution has started/)
})

it('continues the default car rotation over successive weekly rollovers', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  for (const [index, car] of ['blue', 'red', 'green', 'yellow'].entries()) {
    const target = nextWeek + index * 7
    const window = naturalPartitionedWindow(target)
    partitions.set(target, new Map())
    await expect(maintainVerifiedCupFallback(config, () => window.startsAt - 240_000)).resolves.toBe(target)
    const selected = await gate(target)
    const configuration = await partitionSelection(repository(target), selected)
    expect(configuration.snapshot).toMatchObject({ week: target, car, scoring: TUNED_CUP_SCORING })
    expect(configuration.snapshot.extraReward).toBeUndefined()
    expect(selected.document.effectiveWindow).toEqual(window)
    await expect(activeCupWeek(config, window.startsAt)).resolves.toBe(target)
  }
})

it('uses the shifted effective boundary for the next fallback and subsequent owner publication', async () => {
  await commitTail(nextWeek)
  await editPartitionedCupEnd(config, { week, revision: command.revision, expectedEnd: currentWindow.endsAt, endsAt: cutoff }, () => now)
  const shiftedEnd = cutoff + 7 * 86_400_000
  const thirdWeek = nextWeek + 7
  partitions.set(thirdWeek, new Map())
  await expect(maintainVerifiedCupFallback(config, () => shiftedEnd - 240_000)).resolves.toBe(thirdWeek)
  const selected = await gate(thirdWeek)
  expect(selected.document.effectiveWindow).toEqual({ startsAt: shiftedEnd, endsAt: shiftedEnd + 7 * 86_400_000 })
  await expect(activeCupWeek(config, shiftedEnd - 1)).resolves.toBe(nextWeek)
  await expect(activeCupWeek(config, shiftedEnd)).resolves.toBe(thirdWeek)
  await expect(requireNaturalPublicationWindow(config, thirdWeek + 7, shiftedEnd)).resolves.toEqual({
    startsAt: shiftedEnd + 7 * 86_400_000, endsAt: shiftedEnd + 14 * 86_400_000,
  })
})

it('keeps the first publication owner-controlled and never supersedes a published successor', async () => {
  const tick = () => currentWindow.endsAt
  const owner = await gate(nextWeek)
  await expect(maintainVerifiedCupFallback(config, tick)).resolves.toBeUndefined()
  await commitTail(nextWeek)
  await expect(maintainVerifiedCupFallback(config, tick)).resolves.toBeUndefined()
  expect(storeOfficialCupCourses).not.toHaveBeenCalled()
  expect((await gate(nextWeek)).document).toEqual(owner.document)
})

it('rechecks the owner selection after staging the automatic courses', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  vi.mocked(storeOfficialCupCourses).mockImplementationOnce(async (_config, ids) => {
    seed(nextWeek)
    await commitTail(nextWeek)
    return ids.map(id => `official-event-${digest(id)}`)
  })
  await expect(maintainVerifiedCupFallback(config, () => currentWindow.endsAt - 300_000)).resolves.toBeUndefined()
  expect((await gate(nextWeek)).document.revision).toBe(command.nextRevision)
  expect(await readCupScheduleTail(config)).toEqual({ week: nextWeek, endsAt: successorWindow.endsAt })
})

it('recovers a delayed tick without extending the Cup or hiding a storage failure', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  const tick = () => currentWindow.endsAt + 120_000
  vi.mocked(storeOfficialCupCourses).mockRejectedValueOnce(new Error('Frozen course unavailable'))
  await expect(maintainVerifiedCupFallback(config, tick)).rejects.toThrow('Frozen course unavailable')
  expect(partition(nextWeek).size).toBe(0)
  await expect(maintainVerifiedCupFallback(config, tick)).resolves.toBe(nextWeek)
  const active = await gate(nextWeek)
  expect(active.document.effectiveWindow).toEqual(successorWindow)
  expect(() => requireOpenGate(active, tick())).not.toThrow()
  expect(() => requireOpenGate(active, successorWindow.endsAt)).toThrow('not active')
})

it('closes a fully missed slot without entries and catches up on the next tick', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  const current = nextWeek + 7
  partitions.set(current, new Map())
  const tick = () => successorWindow.endsAt
  await expect(maintainVerifiedCupFallback(config, tick)).resolves.toBe(nextWeek)
  const missed = await gate(nextWeek)
  expect(missed.document.state.finalization).toEqual({ week: nextWeek, revision: missed.document.revision,
    endsAt: successorWindow.endsAt })
  expect(() => requireOpenGate(missed, successorWindow.startsAt)).toThrow('not active')
  expect(partition(nextWeek).size).toBe(3)
  const missedRepository = repository(nextWeek)
  vi.mocked(missedRepository.query).mockResolvedValue([])
  vi.mocked(createCupRepository).mockReturnValueOnce(missedRepository)
  await expect(finalizePartitionedCup(config, nextWeek, tick)).resolves.toEqual([])
  expect((await gate(nextWeek)).document.state.finalization?.frozenTimes).toEqual([])

  await expect(maintainVerifiedCupFallback(config, tick)).resolves.toBe(current)
  const active = await gate(current)
  expect(() => requireOpenGate(active, tick())).not.toThrow()
  await expect(activeCupWeek(config, tick())).resolves.toBe(current)
  await expect(requireNaturalPublicationWindow(config, current + 7, tick())).resolves.toEqual(naturalPartitionedWindow(current + 7))
})

it('refuses to select a Cup for an uncertified client release or invalid storage', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  const tick = () => currentWindow.endsAt - 300_000
  vi.mocked(cupVerifiedReleasePolicy).mockReturnValueOnce(null)
  await expect(maintainVerifiedCupFallback(config, tick)).resolves.toBeUndefined()
  expect(checkDedicatedCupStorage).not.toHaveBeenCalled()
  vi.mocked(checkDedicatedCupStorage).mockResolvedValueOnce(false)
  await expect(maintainVerifiedCupFallback(config, tick)).rejects.toThrow('Invalid dedicated Cup storage')
  expect(storeOfficialCupCourses).not.toHaveBeenCalled()
  expect(partition(nextWeek).size).toBe(0)
  expect(await readCupScheduleTail(config)).toEqual({ week, endsAt: currentWindow.endsAt })
})

it('retains the scheduling lock on a lost selection acknowledgement', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  fault = { week: nextWeek, afterCommit: true }
  const tick = () => currentWindow.endsAt - 300_000
  await expect(maintainVerifiedCupFallback(config, tick)).rejects.toThrow('lost acknowledgement')
  const stored = await gate(nextWeek)
  await expect(maintainVerifiedCupFallback(config, tick)).rejects.toMatchObject({ status: 409 })
  expect((await gate(nextWeek)).document).toEqual(stored.document)
})

it('selects the existing stock contract when tuned clients are not yet released', async () => {
  useOnlyCurrentCup()
  await commitTail(week)
  vi.mocked(cupTunedReleasePolicy).mockReturnValue(null)
  try {
    await expect(maintainVerifiedCupFallback(config, () => currentWindow.endsAt - 240_000)).resolves.toBe(nextWeek)
    const selected = await partitionSelection(repository(nextWeek), await gate(nextWeek))
    expect(selected.snapshot).toMatchObject({ scoring: VERIFIED_CUP_SCORING, timing: 'microseconds' })
  } finally {
    vi.mocked(cupTunedReleasePolicy).mockReturnValue({ github: '5000.1', play: null })
  }
})
