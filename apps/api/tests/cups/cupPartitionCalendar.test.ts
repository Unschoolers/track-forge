import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { FIRST_PARTITIONED_CUP_START, naturalPartitionedWindow, partitionedNaturalWeekAt, requireNaturalPublicationWindow } from '../../src/cups/cupPartitionCalendar.js'
import { activeCupWeek, closedCupCandidateWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { readCupLifecycle, readLegacyCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { createCupRepository } from '../../src/cups/cupPartitionRepository.js'
import { readPartitionedCupGate, type ObservedCupGate } from '../../src/cups/cupPartitionSchedule.js'
import { WEEKLY_CUP_START, PODIUM_SETTLEMENT_GRACE_MS } from '../../../../src/domain/race/cupLeaderboard.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { cupPartitionId } from '../../src/cups/cupStorageLocation.js'

vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn(), readLegacyCupLifecycle: vi.fn(), changeCupLifecycle: vi.fn() }))
vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: vi.fn(() => ({ read: vi.fn(), query: vi.fn(), commit: vi.fn() })) }))
vi.mock('../../src/cups/cupPartitionSchedule.js', () => ({ readPartitionedCupGate: vi.fn() }))

const config = {} as ApiConfig
const first = FIRST_PARTITIONED_CUP_WEEK
const start = FIRST_PARTITIONED_CUP_START
const now = Date.parse('2026-12-17T16:00:00Z')
const prior = { week: first - 7, revision: 'a'.repeat(64), startsAt: Date.parse('2026-12-14T04:59:42.366Z'), endsAt: start }
function gate(week: number): ObservedCupGate {
  return { etag: 'gate', sessionToken: 'session', document: { cupId: cupPartitionId(week), id: 'lifecycle-v1',
    kind: 'weekly-cup-lifecycle', schemaVersion: 1, ttl: -1, revision: 'b'.repeat(64),
    effectiveWindow: naturalPartitionedWindow(week), state: newCupLifecycle(week) } }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readLegacyCupLifecycle).mockResolvedValue({ etag: 'legacy', state: { ...newCupLifecycle(WEEKLY_CUP_START), calendarAdjustments: [prior] } })
})

it('uses the confirmed shifted boundary and never permits retroactive publication', async () => {
  expect(naturalPartitionedWindow(first)).toEqual({ startsAt: start, endsAt: Date.parse('2026-12-28T00:00:00Z') })
  await expect(requireNaturalPublicationWindow(config, first, now)).resolves.toEqual(naturalPartitionedWindow(first))
  expect(readLegacyCupLifecycle).toHaveBeenCalledExactlyOnceWith(config, WEEKLY_CUP_START, 'current')
  await expect(requireNaturalPublicationWindow(config, first, start - 300_000)).rejects.toMatchObject({ status: 409 })
  await expect(requireNaturalPublicationWindow(config, first, start)).rejects.toMatchObject({ status: 409 })
})

it('fails closed if legacy evidence disagrees with the owner-confirmed epoch', async () => {
  vi.mocked(readLegacyCupLifecycle).mockResolvedValue({ etag: 'legacy', state: { ...newCupLifecycle(WEEKLY_CUP_START),
    calendarAdjustments: [{ ...prior, endsAt: start + 86_400_000 }] } })
  await expect(requireNaturalPublicationWindow(config, first, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readLegacyCupLifecycle).mockResolvedValue(undefined)
  await expect(requireNaturalPublicationWindow(config, first, now)).rejects.toMatchObject({ status: 409 })
})

it('requires a contiguous selected predecessor and refuses to overwrite an existing gate', async () => {
  const next = first + 7
  await expect(requireNaturalPublicationWindow(config, next, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readPartitionedCupGate).mockImplementation(async (_repository, week) => week === first ? gate(first) : undefined)
  await expect(requireNaturalPublicationWindow(config, next, now)).resolves.toEqual(naturalPartitionedWindow(next))
  await expect(requireNaturalPublicationWindow(config, first, now)).rejects.toMatchObject({ status: 409 })
  const saved = gate(first)
  vi.mocked(readPartitionedCupGate).mockImplementation(async (_repository, week) => week === first ? {
    ...saved, document: { ...saved.document, effectiveWindow: { ...saved.document.effectiveWindow, endsAt: start + 86_400_000 } },
  } : undefined)
  await expect(requireNaturalPublicationWindow(config, next, now)).rejects.toMatchObject({ status: 409 })
})

it('uses the certified first gate for natural rollover without historical Strong reads', async () => {
  vi.mocked(readPartitionedCupGate).mockImplementation(async (_repository, week) => week === first ? gate(first) : undefined)
  await expect(partitionedNaturalWeekAt(config, start - 1)).resolves.toBeUndefined()
  expect(createCupRepository).not.toHaveBeenCalled()
  await expect(activeCupWeek(config, start)).resolves.toBe(first)
  await expect(activeCupWeek(config, naturalPartitionedWindow(first).endsAt)).resolves.toBe(first + 7)
  await expect(closedCupCandidateWeek(config, naturalPartitionedWindow(first).endsAt + PODIUM_SETTLEMENT_GRACE_MS)).resolves.toBe(first)
  expect(readCupLifecycle).not.toHaveBeenCalled()
  expect(readLegacyCupLifecycle).not.toHaveBeenCalled()
  vi.mocked(readPartitionedCupGate).mockResolvedValue(undefined)
  await expect(partitionedNaturalWeekAt(config, start)).resolves.toBeUndefined()
})
