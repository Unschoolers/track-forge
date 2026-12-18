import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { projectEconomy, readEconomyDay } from '../../src/progression/economyFeed.js'

const grant = { kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, type: 'quest-reward',
  timestamp: 0, sequence: 1, id: 'paint:q', sourceId: 'q', delta: { rose: 1, cyan: 3 } }

function fixture(changes: unknown[]) {
  const rows = new Map<string, unknown>()
  const readNext = vi.fn().mockResolvedValue({ statusCode: 304, continuationToken: 'end' })
    .mockResolvedValueOnce({ statusCode: 200, continuationToken: 'first', result: changes })
  const getChangeFeedIterator = vi.fn(() => ({ readNext }))
  const players = { items: { getChangeFeedIterator } } as unknown as Container
  const batch = vi.fn(async (ops: {resourceBody: {id: string}}[]) => {
    for (const op of ops) rows.set(op.resourceBody.id, { ...op.resourceBody, _etag: 'revision' })
    return { result: ops.map(() => ({ statusCode: 201 })) }
  })
  const store = { items: { batch }, item: (id: string) => ({
    read: async () => ({ resource: structuredClone(rows.get(id)) }),
  }) } as unknown as Container
  return { players, store, batch, readNext, getChangeFeedIterator }
}

it('groups by UTC delivery day and commits days with the resumable feed position', async () => {
  const { players, store, batch, getChangeFeedIterator } = fixture([
    { kind: 'progress' }, grant, { ...grant, id: 'paint:r', earnedAt: 0, timestamp: 86400000 },
  ])
  expect((await readEconomyDay(store, '1970-01-01')).caughtUpAt).toBeNull()
  await projectEconomy(players, store)
  expect(batch.mock.calls[0][0].map(op => op.resourceBody.id)).toEqual(['1970-01-01', '1970-01-02', 'checkpoint'])
  expect(batch.mock.calls[1][0][0]).toMatchObject({ operationType: 'Replace', ifMatch: 'revision' })
  expect(getChangeFeedIterator).toHaveBeenLastCalledWith(expect.objectContaining({
    changeFeedStartFrom: expect.objectContaining({ continuationToken: 'first' }),
  }))
  expect(await readEconomyDay(store, '1970-01-02')).toMatchObject({
    transactions: 1, totalGranted: 4, percentGranted: { rose: 25, cyan: 75 }, caughtUpAt: expect.any(Number),
  })
  expect((await readEconomyDay(store, '1970-01-03')).percentGranted.rose).toBe(0)
})

it('stops on invalid ledger data without checkpointing a partial page', async () => {
  const { players, store, batch } = fixture([grant, { kind: 'paint-transaction' }])
  await expect(projectEconomy(players, store)).rejects.toThrow('Invalid paint transaction')
  expect(batch).not.toHaveBeenCalled()
})

it('retries a rejected atomic batch without double counting', async () => {
  const { players, store, batch, readNext } = fixture([grant])
  batch.mockResolvedValueOnce({ result: [{ statusCode: 424 }, { statusCode: 412 }] })
  await expect(projectEconomy(players, store)).rejects.toThrow('transaction failed')
  expect(readNext).toHaveBeenCalledTimes(1)
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'first', result: [grant] })
  await projectEconomy(players, store)
  expect((await readEconomyDay(store, '1970-01-01')).transactions).toBe(1)
})

it('combines successive pages and leaves the initial backfill visibly incomplete', async () => {
  const { players, store, readNext } = fixture([grant])
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'second', result: [{ ...grant, id: 'paint:s' }] })
    .mockResolvedValueOnce({ statusCode: 503 })
  await expect(projectEconomy(players, store)).rejects.toThrow('503')
  expect(await readEconomyDay(store, '1970-01-01')).toMatchObject({ transactions: 2, totalGranted: 8, caughtUpAt: null })
})
