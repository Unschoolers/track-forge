import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { createCupRepository, type CupRepository, type CupWrite } from '../../src/cups/cupPartitionRepository.js'
import { readPartitionedCupGate, commitPartitionedCupMutation, type ObservedCupGate } from '../../src/cups/cupPartitionSchedule.js'
import { requireOpenGate, partitionSelection } from '../../src/cups/cupPartitionParticipant.js'
import { preparePartitionedHandoff, recoverPartitionedHandoff } from '../../src/cups/cupPartitionHandoff.js'
import { naturalPartitionedWindow, partitionedNaturalWeekAt, projectedPartitionedWindow } from '../../src/cups/cupPartitionCalendar.js'
import { FIRST_PARTITIONED_CUP_WEEK, cupPartitionId } from '../../src/cups/cupStorageLocation.js'
import { reschedulePublishedCup } from '../../src/admin/cups/adminPartitionedCupReschedule.js'
import { withCupScheduleLock } from '../../src/cups/cupScheduleLock.js'
import { executePartitionedCupAdvance, previewPartitionedCupAdvance } from '../../src/admin/cups/adminPartitionedCupAdvance.js'
import { editPartitionedCupEnd } from '../../src/admin/cups/adminPartitionedCupEnd.js'
import { openManifest } from '../../src/cups/cupManifestRecord.js'
import { newCupLifecycle, reserveCupProofWriter, decodeAdminEarlyAdvance, decodeEarlyAdvance } from '../../../../src/domain/race/cupLifecycle.js'
import { weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING, decodeWeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'

vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: vi.fn() }))
vi.mock('../../src/cups/cupPublicationRelease.js', () => ({ requireCupCalendarRelease: vi.fn(), requireCupShiftedAdvanceRelease: vi.fn(), cupShiftedAdvanceReleasePolicy: () => ({ github: '5000.1', play: null }) }))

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
  vi.mocked(createCupRepository).mockImplementation((_config, id) => repository(id))
})

async function gate(week: number) {
  return requireFixture(await readPartitionedCupGate(repository(week), week))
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
