import { expect, it } from 'vitest'
import { connectCloudProgress, emptyCloudAccount } from '../fixtures/scenarioCloudProgress'
import { INBOX_RETENTION_MS } from '@/domain/progression/inbox'

function pendingResponse() {
  let resolve!: (value: Response) => void
  const promise = new Promise<Response>(done => { resolve = done })
  return { promise, resolve }
}

it('shares a live inventory GET and releases it as soon as it settles', async () => {
  const { client, transport } = await connectCloudProgress()
  transport.mockClear()
  const [first, second] = await Promise.all([client.refresh(), client.refresh(undefined, false)])
  expect(transport).toHaveBeenCalledOnce()
  expect(first).toBe(second)
  await client.refresh()
  expect(transport).toHaveBeenCalledTimes(2)
})

it('detaches a cancelled subscriber without aborting the other caller', async () => {
  const { client, transport } = await connectCloudProgress()
  const pending = pendingResponse()
  transport.mockClear().mockReturnValueOnce(pending.promise)
  const first = new AbortController()
  const abandoned = client.refresh(first.signal)
  const active = client.refresh(new AbortController().signal)
  first.abort(new Error('Screen closed'))
  await expect(abandoned).rejects.toThrow('Screen closed')
  expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
  pending.resolve(emptyCloudAccount())
  await expect(active).resolves.toMatchObject({ userId: '1001' })
  expect(transport).toHaveBeenCalledOnce()
})

it('never shares a pre-claim inventory read with the refresh after a committed gift', async () => {
  const { client, transport } = await connectCloudProgress()
  const pending = pendingResponse()
  const gift = { key: 'a'.repeat(32), status: 'claimed', rewardKind: 'paint-can', color: 'red',
    quantity: 1, issuedAt: 1, expiresAt: 1 + INBOX_RETENTION_MS, claimedAt: 2 }
  transport.mockClear().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json({ gift }))
  const old = client.refresh()
  await expect(client.claimGift(gift.key)).resolves.toEqual({ gift, inventoryRefreshFailed: false })
  expect(transport.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST', 'GET'])
  pending.resolve(emptyCloudAccount())
  await expect(old).rejects.toThrow('Stale')
})

it('releases a shared failure so the next refresh reaches the server', async () => {
  const { client, transport } = await connectCloudProgress()
  transport.mockClear().mockResolvedValueOnce(Response.json({}, { status: 400 }))
  const failures = await Promise.allSettled([client.refresh(), client.refresh()])
  expect(failures.map(result => result.status)).toEqual(['rejected', 'rejected'])
  await expect(client.refresh()).resolves.toMatchObject({ userId: '1001' })
  expect(transport).toHaveBeenCalledTimes(2)
})
