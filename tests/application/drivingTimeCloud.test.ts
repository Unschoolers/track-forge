import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { newQuestLedger } from '@/domain/progression/quests'

function setup() {
  const identity = { requestCredential: vi.fn(async () => 'token'), clearCredentialState: vi.fn(async () => undefined) }
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '123', accountKind: 'registered',
    progress: { ledger: newQuestLedger(0), ownedOutfits: [], revision: 1, legacyImported: false } }))
  const client = new CloudProgressClient('https://game.example/api', identity, transport)
  return { client, identity, transport }
}

it('posts cumulative minutes through the existing account boundary and accepts only 204', async () => {
  const { client, transport } = setup()
  await client.signIn()
  const owner = { userId: '123', epoch: client.accountEpoch() }
  const minutes = [{ minute: 12345, ms: 1500 }]
  transport.mockResolvedValueOnce(new Response(null, { status: 204 }))
  await client.recordDrivingTime(owner, minutes)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/driving-time', expect.objectContaining({
    method: 'POST', body: JSON.stringify({ minutes }), credentials: 'omit',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token', 'X-TrackForge-Shop': '2' },
  }))
  transport.mockResolvedValueOnce(Response.json({}))
  await expect(client.recordDrivingTime(owner, minutes)).rejects.toThrow('Invalid cloud response')
})

it('never requests credentials or sends for a stale, missing or unsynced account', async () => {
  const { client, identity, transport } = setup()
  await expect(client.recordDrivingTime({ userId: '123', epoch: 0 }, [{ minute: 1, ms: 1 }])).rejects.toThrow()
  expect(identity.requestCredential).not.toHaveBeenCalled()
  await client.signIn()
  const count = transport.mock.calls.length
  await expect(client.recordDrivingTime({ userId: '456', epoch: client.accountEpoch() }, [{ minute: 1, ms: 1 }])).rejects.toThrow()
  await expect(client.recordDrivingTime({ userId: '123', epoch: client.accountEpoch() + 1 }, [{ minute: 1, ms: 1 }])).rejects.toThrow()
  expect(transport).toHaveBeenCalledTimes(count)
  expect(identity.requestCredential).toHaveBeenCalledOnce()
})

it('keeps the active account and epoch unchanged when telemetry is rejected', async () => {
  const { client, identity, transport } = setup()
  await client.signIn()
  const epoch = client.accountEpoch()
  transport.mockResolvedValueOnce(new Response(null, { status: 401 }))
  await expect(client.recordDrivingTime({ userId: '123', epoch }, [{ minute: 1, ms: 1 }])).rejects.toThrow()
  expect(client.snapshot()?.userId).toBe('123')
  expect(client.accountEpoch()).toBe(epoch)
  expect(identity.requestCredential).toHaveBeenCalledOnce()
})
