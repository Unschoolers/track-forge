import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { planEarlyCupAdvance } from '../../../../src/domain/race/cupEarlyAdvance.js'
import { advanceVerifiedCup, beginCupFinalization, commitCupAdvance, releaseCupWriter, reserveCupAdvance, reserveCupWriter } from '../../../../src/domain/race/cupLifecycle.js'
import { changeCupLifecycle, readCupLifecycle, commitCupFinalizationSnapshot, commitCupLifecycleSnapshot } from '../../src/cups/cupLifecycleStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ requirePartitionSession: async () => 'legacy-gate-session' }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const owner = 'a'.repeat(32)
const writer = { token: 'b'.repeat(32), week, purpose: 'score' as const }
const plan = requireFixture(planEarlyCupAdvance({ revision: 'a'.repeat(64), snapshot: weeklyCup(week) },
  { revision: 'b'.repeat(64), snapshot: weeklyCup(week + 7) }, week * 86400000 + 1000))
let stored: (Record<string, unknown> & { _etag: string }) | undefined
let etag = 0
const read = vi.fn()
const create = vi.fn()
const replace = vi.fn()
const batch = vi.fn()
function persist(row: Record<string, unknown>) { stored = structuredClone({ ...row, _etag: String(++etag) }) }
beforeEach(() => {
  stored = undefined
  etag = 0
  vi.resetAllMocks()
  read.mockImplementation(async () => stored ? { statusCode: 200, resource: structuredClone(stored) } : { statusCode: 404 })
  create.mockImplementation(async (row: Record<string, unknown>) => {
    if (stored) throw { code: 409 }
    persist(row)
  })
  replace.mockImplementation(async (row: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
    if (stored?._etag !== options.accessCondition.condition) throw { code: 412 }
    persist(row)
  })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { create, batch }, item: () => ({ read, replace }) } as unknown as ReturnType<typeof cosmosContainer>)
})
it('serializes a racing result reservation and early closure on the same conditional record', async () => {
  const results = await Promise.allSettled([
    changeCupLifecycle(config, week, state => reserveCupWriter(state, writer)),
    changeCupLifecycle(config, week, state => reserveCupAdvance(state, owner)),
  ])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const winner = requireFixture(await readCupLifecycle(config, week)).state
  if (winner.advanceToken === owner) {
    expect(winner.writers).toEqual([])
  } else {
    expect(winner.writers).toEqual([writer])
    await changeCupLifecycle(config, week, state => releaseCupWriter(state, writer.token))
    await changeCupLifecycle(config, week, state => reserveCupAdvance(state, owner))
  }
  const closed = await changeCupLifecycle(config, week, state => commitCupAdvance(state, owner, plan))
  expect(closed.committed?.plan).toEqual(plan)
  await expect(changeCupLifecycle(config, week, state => reserveCupWriter(state, writer))).rejects.toMatchObject({ status: 409 })
  const writes = replace.mock.calls.length
  expect(await changeCupLifecycle(config, week, state => commitCupAdvance(state, owner, plan))).toEqual(closed)
  expect(replace).toHaveBeenCalledTimes(writes)
})
it('fails closed on corrupt success and denied reads instead of creating a fresh gate', async () => {
  read.mockResolvedValueOnce({ statusCode: 200, resource: undefined })
  await expect(changeCupLifecycle(config, week, state => reserveCupAdvance(state, owner))).rejects.toThrow('Invalid stored Cup lifecycle')
  read.mockRejectedValueOnce({ code: 403 })
  await expect(readCupLifecycle(config, week)).rejects.toEqual({ code: 403 })
  expect(create).not.toHaveBeenCalled()
})

it('commits a frozen closure with an optimistic batch, and rejects a completed intervening writer', async () => {
  await changeCupLifecycle(config, week, state => reserveCupWriter(state, writer))
  await changeCupLifecycle(config, week, state => releaseCupWriter(state, writer.token))
  const observed = requireFixture(await readCupLifecycle(config, week))
  const closed = requireFixture(commitCupAdvance(requireFixture(reserveCupAdvance(observed.state, owner)), owner, plan, [100, 100, 200]))
  batch.mockImplementation(async (operations: { ifMatch?: string; resourceBody: Record<string, unknown> }[]) => {
    const op = requireFixture(operations[0])
    if (op.ifMatch !== stored?._etag) return { result: [{ statusCode: 412 }] }
    persist(op.resourceBody)
    return { result: [{ statusCode: 200 }] }
  })
  await changeCupLifecycle(config, week, state => reserveCupWriter(state, writer))
  await changeCupLifecycle(config, week, state => releaseCupWriter(state, writer.token))
  await expect(commitCupLifecycleSnapshot(config, observed, closed)).rejects.toMatchObject({ status: 409 })
  expect((await readCupLifecycle(config, week))?.state.committed).toBeNull()
  const fresh = requireFixture(await readCupLifecycle(config, week))
  await commitCupLifecycleSnapshot(config, fresh, closed)
  expect((await readCupLifecycle(config, week))?.state.committed?.frozenTimes).toEqual([100, 100, 200])
  await expect(commitCupLifecycleSnapshot(config, fresh, closed)).resolves.toBeUndefined()
})


it('rejects a stale natural closure snapshot and returns only the first durable distribution', async () => {
  const identity = { week, revision: plan.previous.revision, endsAt: weeklyCup(week).endsAt }
  await changeCupLifecycle(config, week, state => beginCupFinalization(state, identity, identity.endsAt))
  const observed = requireFixture(await readCupLifecycle(config, week))
  const successor = { ...writer, week: week + 7, purpose: 'schedule' as const }
  await changeCupLifecycle(config, week, state => reserveCupWriter(state, successor))
  await expect(commitCupFinalizationSnapshot(config, observed, identity, [100, 200])).rejects.toMatchObject({ status: 409 })
  const fresh = requireFixture(await readCupLifecycle(config, week))
  await expect(commitCupFinalizationSnapshot(config, fresh, identity, [100, 200])).resolves.toEqual([100, 200])
  await expect(commitCupFinalizationSnapshot(config, fresh, identity, [999])).resolves.toEqual([100, 200])
  expect((await readCupLifecycle(config, week))?.state.finalization?.frozenTimes).toEqual([100, 200])
})


it('recovers the first immutable early-advance distribution after a lost write acknowledgement', async () => {
  await changeCupLifecycle(config, week, state => advanceVerifiedCup(state, owner, plan))
  const observed = requireFixture(await readCupLifecycle(config, week, 'current'))
  replace.mockImplementationOnce(async (row: Record<string, unknown>) => {
    persist(row)
    throw new Error('Lost acknowledgement')
  })
  await expect(commitCupFinalizationSnapshot(config, observed, plan.previous, [100, 200])).resolves.toEqual([100, 200])
  await expect(commitCupFinalizationSnapshot(config, observed, plan.previous, [999])).resolves.toEqual([100, 200])
  expect((await readCupLifecycle(config, week, 'current'))?.state.committed?.verifiedPending).toBeUndefined()
})
