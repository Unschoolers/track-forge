import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WEEKLY_CUP_START, weeklyCup } from '../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from './cloudCosmos.js'
import { getConfig } from './config.js'
import { freezeHistoricalCup, historicalCupManifest, type HistoricalCupManifest } from './historicalCupManifest.js'
import { weeklyCupHistory } from './migrations/weeklyCupHistory.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./config.js', () => ({ getConfig: vi.fn(() => ({})) }))

const stored = new Map<string, HistoricalCupManifest>()
const read = vi.fn()
const create = vi.fn()
const item = vi.fn()
const phase = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-14T01:00:00Z'))
  stored.clear()
  vi.clearAllMocks()
  read.mockImplementation(async (key: string) => {
    const resource = stored.get(key)
    if (!resource) throw { code: 404 }
    return { resource: structuredClone(resource) }
  })
  item.mockImplementation((id: string, key: string) => {
    expect(id).toBe('manifest')
    return { read: () => read(key) }
  })
  create.mockImplementation(async (row: HistoricalCupManifest) => {
    if (stored.has(row.userId)) throw { code: 409 }
    stored.set(row.userId, JSON.parse(JSON.stringify(row)) as HistoricalCupManifest)
    return {}
  })
  vi.mocked(cosmosContainer).mockReturnValue({ item, items: { create } } as unknown as ReturnType<typeof cosmosContainer>)
})
afterEach(() => vi.useRealTimers())

it('freezes the exact previous Cup car, course order and extra reward', () => {
  const row = historicalCupManifest(WEEKLY_CUP_START + 7)
  expect(row.snapshot).toEqual(weeklyCup(WEEKLY_CUP_START + 7))
  expect(row.snapshot).toMatchObject({ car: 'yellow', extraReward: { skinId: 'yellow:vintage', topRank: 3 } })
  expect(row.admission).toBe('closed')
  expect(row.ttl).toBe(-1)
  expect(row.revision).toMatch(/^[a-f0-9]{64}$/)
  expect(row.revision).not.toBe(historicalCupManifest(WEEKLY_CUP_START).revision)
})

it('plans closed weeks only, never writes during dry run, and safely repeats a migration', async () => {
  const first = await weeklyCupHistory.plan(undefined, phase)
  if (!first) throw new Error('Missing first migration batch')
  expect(first.operations).toBe(1)
  expect(create).not.toHaveBeenCalled()
  expect(await weeklyCupHistory.apply(first, phase)).toEqual({ applied: 1, counts: { frozen: 1 } })
  expect(await weeklyCupHistory.apply(first, phase)).toEqual({ applied: 0, counts: { frozen: 1 } })
  expect((await weeklyCupHistory.plan(undefined, phase))?.operations).toBe(0)
  const second = await weeklyCupHistory.plan(first.next, phase)
  if (!second) throw new Error('Missing second migration batch')
  expect(second.next).toBe(String(WEEKLY_CUP_START + 7))
  expect(await weeklyCupHistory.plan(second.next, phase)).toBeUndefined()
  expect(cosmosContainer).toHaveBeenCalledWith(getConfig(), 'inbox')
})

it('fails closed on a conflicting revision or altered historical settings without overwriting', async () => {
  const expected = historicalCupManifest(WEEKLY_CUP_START)
  for (const corrupt of [{ ...expected, revision: '0'.repeat(64) },
    { ...expected, snapshot: { ...expected.snapshot, car: 'red' as const } }]) {
    stored.set(expected.userId, corrupt)
    await expect(weeklyCupHistory.plan(undefined, phase)).rejects.toThrow('conflicts')
    await expect(freezeHistoricalCup(getConfig(), expected)).rejects.toThrow('conflicts')
    expect(stored.get(expected.userId)).toEqual(corrupt)
  }
})

it('does not mistake a storage outage for an absent record or accept an invalid cursor', async () => {
  read.mockRejectedValueOnce({ code: 403 })
  await expect(weeklyCupHistory.plan(undefined, phase)).rejects.toEqual({ code: 403 })
  await expect(weeklyCupHistory.plan('bad', phase)).rejects.toMatchObject({ status: 400 })
  expect(create).not.toHaveBeenCalled()
})

it('plans a missing historical week for an empty SDK 404 but rejects an empty successful response', async () => {
  read.mockResolvedValueOnce({ statusCode: 404, resource: undefined })
  expect(await weeklyCupHistory.plan(undefined, phase)).toMatchObject({ operations: 1 })
  read.mockResolvedValueOnce({ statusCode: 200, resource: undefined })
  await expect(weeklyCupHistory.plan(undefined, phase)).rejects.toThrow('Missing historical Cup manifest resource.')
  expect(create).not.toHaveBeenCalled()
})
