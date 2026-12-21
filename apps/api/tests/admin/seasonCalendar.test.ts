import { beforeEach, expect, it, vi } from 'vitest'
import { newSeason, winterSeason } from '../../../../src/domain/progression/seasonDefinition.js'
import { seasonWindows, seasonWindowsFrom } from '../../src/admin/seasons/windows.js'
import { requireSeasonCalendar } from '../../src/admin/seasons/calendar.js'
import { randomUUID } from 'node:crypto'

const first = 20843
const weekMs = 604800000
const base = winterSeason.endsAt
const gates = vi.hoisted(() => new Map<number, { document: {
  effectiveWindow: { startsAt: number; endsAt: number }
  outgoingHandoff?: { cascade: boolean }
} }>())
const observe = vi.hoisted(() => vi.fn().mockResolvedValue('observed-session'))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: async () => 20850 }))
vi.mock('../../src/cups/cupPartitionCalendar.js', () => ({
  naturalPartitionedWindow: (week: number) => ({ startsAt: base + (week - first) / 7 * weekMs, endsAt: base + ((week - first) / 7 + 1) * weekMs }),
  projectedPartitionedWindow: async (_config: unknown, week: number) => ({ startsAt: base + (week - first) / 7 * weekMs, endsAt: base + ((week - first) / 7 + 1) * weekMs }),
}))
vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: (_config: unknown, week: number) => week }))
vi.mock('../../src/cups/cupPartitionSchedule.js', () => ({ readPartitionedCupGate: async (week: number) => gates.get(week) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ requirePartitionSession: observe }))
const config = { cosmosEndpoint: '', databaseId: '', googleClientId: '' }
const guard = { setTail: vi.fn() }
beforeEach(() => { gates.clear(); observe.mockClear() })

it('offers 26 future windows after Winter and follows selected gates', async () => {
  gates.set(first, { document: { effectiveWindow: { startsAt: base, endsAt: base + weekMs - 1000 }, outgoingHandoff: { cascade: true } } })
  const windows = await seasonWindows(config, base - 1)
  expect(windows).toHaveLength(26)
  expect(windows[0]).toEqual({ week: first, startsAt: base, endsAt: base + weekMs - 1000 })
  expect(windows[1]).toEqual({ week: first + 7, startsAt: base + weekMs - 1000, endsAt: base + 2 * weekMs - 1000 })
})

it('checks exact effective windows and rejects gaps or changed calendar dates', async () => {
  const season = { ...newSeason(randomUUID()), weeks: [first, first + 7], startsAt: base, endsAt: base + 2 * weekMs }
  expect(await seasonWindowsFrom(config, first, 2)).toEqual([
    { week: first, startsAt: base, endsAt: base + weekMs },
    { week: first + 7, startsAt: base + weekMs, endsAt: base + 2 * weekMs },
  ])
  await expect(requireSeasonCalendar(config, season, guard)).resolves.toBeUndefined()
  await expect(requireSeasonCalendar(config, { ...season, endsAt: season.endsAt + 1 }, guard)).rejects.toMatchObject({ status: 400 })
  gates.set(first, { document: { effectiveWindow: { startsAt: base, endsAt: base + weekMs } } })
  gates.set(first + 7, { document: { effectiveWindow: { startsAt: base + weekMs + 1, endsAt: base + 2 * weekMs } } })
  const committed = { ...guard, tail: { week: first + 7, endsAt: season.endsAt } }
  await expect(requireSeasonCalendar(config, season, committed)).rejects.toMatchObject({ status: 400 })
  expect(observe).toHaveBeenCalledTimes(2)
  expect(await seasonWindowsFrom(config, first, 2)).toHaveLength(2)
})

it('reserves owner-projected weeks from the committed tail of an earlier shift', async () => {
  const early = base + weekMs - 1000
  const tail = { week: first, endsAt: early }
  const season = { ...newSeason(randomUUID()), weeks: [first + 7, first + 14], startsAt: early, endsAt: early + 2 * weekMs }
  await expect(requireSeasonCalendar(config, season, { ...guard, tail })).resolves.toBeUndefined()
  await expect(requireSeasonCalendar(config, season, guard)).rejects.toMatchObject({ status: 400 })
  expect(observe).not.toHaveBeenCalled()
})

it('rejects Winter Cup membership and out-of-range calendar requests', async () => {
  const season = { ...newSeason(randomUUID()), weeks: [20836], startsAt: base, endsAt: base + weekMs }
  await expect(requireSeasonCalendar(config, season, guard)).rejects.toMatchObject({ status: 400 })
  await expect(seasonWindowsFrom(config, first, 27)).rejects.toThrow('Invalid season calendar range.')
})
