import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { FORGE_PASS, forgeReward, forgeSpinSourceId, type ForgeSpin } from '@/domain/progression/forgePass'
import { newQuestLedger, periodIds } from '@/domain/progression/quests'

const spins: ForgeSpin[] = []
for (let day = 1; day <= FORGE_PASS.levels; day++) {
  for (const lane of ['free', 'founder'] as const) {
    if (forgeReward(day, lane)?.kind === 'spin' && spins.length < 10) spins.push({ seasonId: FORGE_PASS.id, day, lane })
  }
}
const ledger = newQuestLedger(FORGE_PASS.startsAt)
const pass = { seasonId: FORGE_PASS.id, days: Array.from({ length: 19 }, (_, i) => periodIds(FORGE_PASS.startsAt).daily + i), spins: [] }
const initial = { ledger, revision: 1, legacyImported: false, ownedOutfits: [], featuredPaintCar: 'green', forgePassV2: pass }
const committed = { ...initial, revision: 2, ledger: { ...ledger, balance: 10, inventory: { ...ledger.inventory, green: 10 } },
  forgePassV2: { ...pass, spins: spins.map(spin => ({ ...spin, color: 'green' })) } }
const transactions = spins.map((spin, i) => {
  const sourceId = forgeSpinSourceId(spin)
  return { id: `paint:${sourceId}`, sourceId, type: 'live-event-reward', kind: 'paint-transaction',
    schemaVersion: 1, economyVersion: 1, sequence: i + 2, timestamp: FORGE_PASS.startsAt, delta: { green: 1 } }
})

async function setup() {
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '1001', progress: initial }))
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => 'credential', clearCredentialState: async () => undefined,
  }, transport)
  await client.signIn()
  return { client, transport }
}

it('accepts a batch only with all matching individual receipts', async () => {
  const { client, transport } = await setup()
  transport.mockResolvedValueOnce(Response.json({ userId: '1001', progress: committed, transactions }))
  const result = await client.spinForgeWheelBatch(spins)
  expect(result.progress?.forgePass?.spins).toHaveLength(10)
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/forge-pass/spin-batch?backgrounds=1',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ spins }) }))
})

it('rejects missing, reordered and inconsistent batch receipts before updating the account', async () => {
  const { client, transport } = await setup()
  const invalid = [undefined, transactions.slice(1), [...transactions].reverse(),
    transactions.map((tx, index) => index ? tx : { ...tx, delta: { green: 1, gold: 1 } })]
  for (const receipts of invalid) {
    transport.mockResolvedValueOnce(Response.json({ userId: '1001', progress: committed, transactions: receipts }))
    await expect(client.spinForgeWheelBatch(spins)).rejects.toThrow()
    expect(client.snapshot()?.progress?.revision).toBe(1)
  }
})

it('refreshes spent slots after a conflict without drawing a replacement batch', async () => {
  const { client, transport } = await setup()
  transport.mockClear()
  transport.mockResolvedValueOnce(Response.json({ error: 'Some spins were already used.' }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ userId: '1001', progress: committed }))
  await expect(client.spinForgeWheelBatch(spins)).rejects.toThrow('Reopen the pass')
  expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'GET'])
  expect(client.snapshot()?.progress?.forgePass?.spins).toHaveLength(10)
})
