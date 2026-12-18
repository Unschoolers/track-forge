import { fixture } from './dailyFeedFixture.js'
import { expect, it } from 'vitest'
import { ACTIVITY_PARTITION, projectActivity, readActivityDay } from '../../src/progression/activityFeed.js'

it('projects receipts by UTC occurrence day and preserves legacy counts', async () => {
  const { players, store, batch } = fixture([
    { kind: 'progress' },
    { kind: 'activity-receipt', occurredAt: 0, summary: { kind: 'build' } },
    { kind: 'activity-receipt', occurredAt: 0, summary: { kind: 'finish' } },
    { kind: 'activity-receipt', occurredAt: 0 },
    { kind: 'activity-receipt', occurredAt: 86400000, summary: { kind: 'win-only' } },
  ])
  await projectActivity(players, store)
  expect(batch.mock.calls[0][1]).toBe(ACTIVITY_PARTITION)
  expect(await readActivityDay(store, '1970-01-01')).toMatchObject({
    transactions: 3, caughtUpAt: expect.any(Number), totals: { builds: 1, finishes: 1, unknownCar: 1, legacy: 1 },
  })
  expect(await readActivityDay(store, '1970-01-02')).toMatchObject({ transactions: 1, totals: { winOnly: 1 } })
})

it('rejects invalid receipts without committing the page', async () => {
  const { players, store, batch } = fixture([
    { kind: 'activity-receipt', occurredAt: 0, summary: { kind: 'build' } },
    { kind: 'activity-receipt', occurredAt: -1 },
  ])
  await expect(projectActivity(players, store)).rejects.toThrow('Invalid activity time')
  expect(batch).not.toHaveBeenCalled()
})

it('fails when the atomic checkpoint is rejected', async () => {
  const { players, store, batch } = fixture([{ kind: 'activity-receipt', occurredAt: 0 }])
  batch.mockResolvedValueOnce({ result: [{ statusCode: 412 }] })
  await expect(projectActivity(players, store)).rejects.toThrow('transaction failed')
})
