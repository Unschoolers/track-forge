import { SLEIGH_SKIN_ID } from '../../../../src/domain/progression/vehicleSkinId.js'
import { FORGE_PASS, forgeReward, forgeSpinSourceId, type ForgeSpin } from "../../../../src/domain/progression/forgePass.js"
import { winterCardOutfit } from "../../../../src/domain/progression/winterCards.js"
import { publicProgress } from "../../src/progression/progress.js"
import { grantWeeklyCupRewards } from '../../src/cups/weeklyCupXp.js'
import { claimForgeSpin, claimForgeSpinBatch } from "../../src/progression/forgeSpin.js"
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { authorizeDriverRace, recordDriverFinish, readDriverReceipt, claimDriverLevel } from '../../src/progression/driverProgressRepository.js'
import type { PlayerProgress } from '../../src/progression/progress.js'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import { acceptCommunityPolicy, claimReward, equipPaint, requireRevision, exchangePaint, decodePaintConversion } from '../../src/progression/progress.js'
import { initializeProgress, readProgress, changeProgress, commitVerifiedOutfit, commitVerifiedActivity, claimLiveEventReward, ensurePaintLedger, changeProgressWithReceipt, listPaintTransactions, inspectPaintWallet, recordWeeklyCupEntitlement, deliverWeeklyCupEntitlement, reconcileRewardEntitlements, inspectRewardIntegrity } from '../../src/progression/repository.js'
import { dailyArcadeGame } from '../../../../src/domain/progression/featuredQuests.js'
import { recordArcadeQuest, verifiedQuestSeason } from '../../src/progression/featuredQuestProgress.js'
import { isRewardComplete, periodIds, questClaimed } from '../../../../src/domain/progression/quests.js'
import { audienceMember, ANNOUNCEMENT_PARTITION } from '../../src/social/announcementAudience.js'
import type { LiveEvent } from '../../../../src/domain/progression/liveChallenge.js'
import { winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { advanceForgePassFromCup } from '../../src/progression/progress.js'
import { createPaintInventory, paintTotal } from '../../../../src/domain/progression/carPaint.js'

const fake = vi.hoisted(() => {
  const documents = new Map<string, PlayerProgress & { _etag: string }>()
  const receipts = new Map<string, Record<string, unknown>>()
  let etag = 0
  const failure = (code: number) => Object.assign(new Error('Cosmos error'), { code })
  const item = (id: string, userId: string) => ({
    async read() {
      const value = id === 'progress' ? documents.get(userId) : receipts.get(`${userId}:${id}`)
      if (!value) throw failure(404)
      return { resource: structuredClone(value) }
    },
    async replace(next: PlayerProgress | Record<string, unknown>, options: { accessCondition: { condition: string } }) {
      const previous = id === 'progress' ? documents.get(userId) : receipts.get(`${userId}:${id}`)
      if (!previous || previous._etag !== options.accessCondition.condition) throw failure(412)
      if (next.userId !== userId || next.id !== id) throw Error('Partition mismatch')
      const value = { ...structuredClone(next), _etag: String(++etag) }
      if (id === 'progress') documents.set(userId, value as PlayerProgress & { _etag: string })
      else receipts.set(`${userId}:${id}`, value)
      return { resource: value }
    },
  })
  const race = { claimBeforeBatch: false }
  const initializeBatch = (create: { resourceBody: Record<string, unknown> }, replace: { resourceBody: PlayerProgress; ifMatch: string }, userId: string) => {
    const guard = replace as unknown as { id: string; ifMatch: string }
    const identityKey = `${userId}:${guard.id}`
    if (race.claimBeforeBatch) {
      race.claimBeforeBatch = false
      receipts.set(identityKey, { ...receipts.get(identityKey), state: 'purging', _etag: 'claimed' })
    }
    const identity = receipts.get(identityKey)
    if (!identity || identity._etag !== guard.ifMatch || identity.kind !== 'guest' || identity.state !== 'active')
      return { result: [{ statusCode: 424 }, { statusCode: 412 }] }
    if (documents.has(userId)) return { result: [{ statusCode: 409 }, { statusCode: 424 }] }
    documents.set(userId, { ...structuredClone(create.resourceBody), _etag: String(++etag) } as PlayerProgress & { _etag: string })
    receipts.set(`${userId}:${guard.id}`, { ...identity, _etag: String(++etag) })
    return { result: [{ statusCode: 201 }, { statusCode: 200 }] }
  }
  const multiReceiptBatch = (operations: unknown, userId: string) => {
      const all = operations as { resourceBody: Record<string, unknown>; ifMatch?: string }[]
      const creates = all.slice(0, -1)
      const replace = all.at(-1)
      const current = documents.get(userId)
      if (!replace || !current || current._etag !== replace.ifMatch) return { result: [{ statusCode: 412 }] }
      if (creates.some(op => receipts.has(`${userId}:${op.resourceBody.id}`))) return { result: [{ statusCode: 409 }] }
      if (creates.some(op => op.resourceBody.userId !== userId) || replace.resourceBody.userId !== userId) throw Error('Partition mismatch')
      for (const op of creates) receipts.set(`${userId}:${op.resourceBody.id}`, structuredClone(op.resourceBody))
      documents.set(userId, { ...structuredClone(replace.resourceBody), _etag: String(++etag) } as PlayerProgress & { _etag: string })
      return { result: [...creates.map(() => ({ statusCode: 201 })), { statusCode: 200 }] }
  }
  function multiReceiptRequired(operations: readonly unknown[]): boolean {
    const last = operations.at(-1) as { resourceBody?: { id?: string } }
    return operations.length > 3 || (operations.length === 3 && last.resourceBody?.id === 'progress')
  }
  const batch = async (operations: [{ resourceBody: Record<string, unknown> }, { resourceBody: PlayerProgress; ifMatch: string }, { id: string; ifMatch: string; resourceBody: { operations: { value: number }[] } }?], userId: string) => {
    if (multiReceiptRequired(operations)) return multiReceiptBatch(operations, userId)
    const [create, replace, fence] = operations
    if (create.resourceBody.kind === 'session-observation') return { result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': 'synthetic-session' } }
    if (create.resourceBody.id === 'progress') return initializeBatch(create, replace, userId)
    if (fence) {
      const identityKey = `${userId}:${fence.id}`
      if (race.claimBeforeBatch) {
        race.claimBeforeBatch = false
        receipts.set(identityKey, { ...receipts.get(identityKey), state: 'purging', _etag: 'claimed' })
      }
      const identity = receipts.get(identityKey)
      if (!identity || identity._etag !== fence.ifMatch || identity.kind !== 'guest' || identity.state !== 'active')
        return { result: [{ statusCode: 424 }, { statusCode: 424 }, { statusCode: 412 }] }
    }
    const key = `${userId}:${create.resourceBody.id}`
    const current = documents.get(userId)
    if (receipts.has(key)) return { result: [{ statusCode: 409 }, { statusCode: 424 }] }
    if (!current || current._etag !== replace.ifMatch) return { result: [{ statusCode: 424 }, { statusCode: 412 }] }
    if (create.resourceBody.userId !== userId || replace.resourceBody.userId !== userId) throw Error('Partition mismatch')
    receipts.set(key, structuredClone(create.resourceBody))
    if (fence) {
      const identityKey = `${userId}:${fence.id}`
      receipts.set(identityKey, { ...receipts.get(identityKey), lastActiveAt: fence.resourceBody.operations[0]?.value, _etag: String(++etag) })
    }
    documents.set(userId, { ...structuredClone(replace.resourceBody), _etag: String(++etag) })
    return { result: [{ statusCode: 201 }, { statusCode: 200 }, ...(fence ? [{ statusCode: 200 }] : [])] }
  }
  const rewardReadGate = { wait: undefined as (() => Promise<void>) | undefined }
  const query = (spec: { query: string; parameters: { name: string; value: unknown }[] }, options: { partitionKey: string }) => ({
    fetchAll: async () => {
      if (options.partitionKey === 'admin-announcements-v1') {
        const now = Number(spec.parameters.find(p => p.name === '@now')?.value)
        const rows = [...receipts.values()].filter(r => r.userId === options.partitionKey && Number(r.expiresAt) > now)
        if (spec.query.includes('SELECT VALUE c.snapshotId')) {
          const member = spec.parameters.find(p => p.name === '@member')?.value
          return { resources: rows.filter(r => r.kind === 'announcement-audience' && Array.isArray(r.members) && r.members.includes(member)).map(r => r.snapshotId) }
        }
        if (spec.query.includes('c.snapshotId')) {
          const snapshots = spec.parameters.find(p => p.name === '@snapshots')?.value
          return { resources: rows.filter(r => r.kind === 'admin-announcement' && r.state === 'sent' && Array.isArray(snapshots) && snapshots.includes(r.snapshotId)) }
        }
        throw Error('Unexpected announcement query')
      }
      if (spec.parameters.some(p => p.name === '@kind' && p.value === 'reward-entitlement')) await rewardReadGate.wait?.()
      const before = Number(spec.parameters.find(p => p.name === '@before')?.value)
      const user = spec.parameters.find(p => p.name === '@user')?.value
      if (options.partitionKey !== user) throw Error('Unscoped history query')
      const kind = spec.parameters.find(p => p.name === '@kind')?.value
      const status = spec.parameters.find(p => p.name === '@status')?.value
      if (kind === 'reward-entitlement') {
        const resources = [...receipts.values()].filter(r => {
          const reward = r.spec as { source: string; week?: number }
          return r.kind === kind && r.userId === user && (!status || (r.status === status && reward.source === 'quest'))
        })
          .sort((a, b) => (status ? 1 : -1) * (Number(a.recordedAt) - Number(b.recordedAt))).slice(0, 26)
        return { resources: structuredClone(resources) }
      }
      const resources = [...receipts.values()].filter(r => r.kind === 'paint-transaction' && r.userId === user && Number(r.sequence) < before)
        .sort((a, b) => Number(b.sequence) - Number(a.sequence)).slice(0, 26)
      return { resources }
    },
  })
  return { documents, receipts, item, batch, query, rewardReadGate, race, create: async (next: PlayerProgress | Record<string, unknown>) => {
    if (next.id !== 'progress') {
      const key = `${next.userId}:${next.id}`
      if (receipts.has(key)) throw failure(409)
      const resource = { ...structuredClone(next), _etag: String(++etag) }
      receipts.set(key, resource)
      return { resource }
    }
    if (documents.has(next.userId as string)) throw failure(409)
    const resource = { ...structuredClone(next), _etag: String(++etag) }
    documents.set(next.userId as string, resource as PlayerProgress & { _etag: string })
    return { resource }
  } }
})
vi.mock('@azure/cosmos', () => ({
  CosmosClient: class {
    database() { return { container: () => ({ item: fake.item, items: { create: fake.create, batch: fake.batch, query: fake.query } }) } }
  },
}))
vi.mock('@azure/identity', () => ({ ManagedIdentityCredential: class {} }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const now = Date.UTC(2026, 10, 29)
const legacy = { version: 3, balance: 1600, inventory: createPaintInventory(100) }
beforeEach(() => { fake.documents.clear(); fake.receipts.clear(); fake.race.claimBeforeBatch = false })
afterEach(() => vi.unstubAllEnvs())

it('atomically initializes once and isolates account partitions', async () => {
  const [first, retry] = await Promise.all([
    initializeProgress(config, '111', now, legacy),
    initializeProgress(config, '111', now, { ...legacy, balance: 0, inventory: createPaintInventory() }),
  ])
  expect(first.ledger).toEqual(retry.ledger)
  expect(first.ledger.balance).toBe(1600)
  expect(await readProgress(config, '222')).toBeNull()
  await initializeProgress(config, '222', now)
  expect((await readProgress(config, '222'))?.ledger.balance).toBe(0)
  expect((await readProgress(config, '111'))?.ledger.balance).toBe(1600)
})

it('retries a transient progress create with the same proposed document', async () => {
  const spy = vi.spyOn(fake, 'create').mockRejectedValueOnce({ statusCode: 503, retryAfterInMs: 0 })
  try {
    const progress = await initializeProgress(config, '333', now)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]?.[0]).toBe(spy.mock.calls[0]?.[0])
    expect((await readProgress(config, '333'))?.id).toBe(progress.id)
  } finally { spy.mockRestore() }
})

it('reads the winning progress after an already-committed create times out', async () => {
  const originalCreate = fake.create
  const spy = vi.spyOn(fake, 'create').mockImplementationOnce(async proposed => {
    await originalCreate(proposed)
    throw Object.assign(new Error('Injected timeout'), { statusCode: 408, retryAfterInMs: 0 })
  })
  try {
    const progress = await initializeProgress(config, '444', now)
    const stored = await readProgress(config, '444')
    expect(spy).toHaveBeenCalledTimes(2)
    expect(spy.mock.calls[1]?.[0]).toBe(spy.mock.calls[0]?.[0])
    expect(fake.documents.size).toBe(1)
    expect(stored?._etag).toBeTruthy()
    expect(progress).toMatchObject({ _etag: stored?._etag, userId: '444', firstSyncedAt: now })
    expect(stored).toMatchObject(progress)
  } finally { spy.mockRestore() }
})

it('does not retry a non-transient progress create failure', async () => {
  const spy = vi.spyOn(fake, 'create').mockRejectedValueOnce({ statusCode: 400 })
  try {
    await expect(initializeProgress(config, '555', now)).rejects.toMatchObject({ statusCode: 400 })
    expect(spy).toHaveBeenCalledOnce()
    expect(fake.documents.has('555')).toBe(false)
  } finally { spy.mockRestore() }
})

it('records first sync once and keeps it private through retries, ledger opening and updates', async () => {
  await initializeProgress(config, '111', now)
  await initializeProgress(config, '111', now + 100)
  await ensurePaintLedger(config, '111', now + 200)
  const updated = await changeProgress(config, '111', current => acceptCommunityPolicy(current, COMMUNITY_POLICY_VERSION, now + 300))
  expect((await readProgress(config, '111'))?.firstSyncedAt).toBe(now)
  expect(publicProgress(updated)).not.toHaveProperty('firstSyncedAt')
})

it('never assigns a first sync to a pre-existing profile on its next write', async () => {
  await initializeProgress(config, '111', now)
  const stored = fake.documents.get('111')
  if (!stored) throw new Error('Missing seeded profile')
  Reflect.deleteProperty(stored, 'firstSyncedAt')
  await initializeProgress(config, '111', now + 100)
  await ensurePaintLedger(config, '111', now + 200)
  expect(await readProgress(config, '111')).not.toHaveProperty('firstSyncedAt')
})

it('records server-accepted finish windows atomically and preserves them across retries and other writes', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const start = now + 12 * 3_600_000
  const day = 86_400_000
  await initializeProgress(config, '111', start)
  const flags = async () => (await readProgress(config, '111'))?.raceMilestones
  expect(await flags()).toEqual({ firstDay: false, nextDay: false, daySeven: false })
  await commitVerifiedActivity(config, '111', start, { id: 'build', occurredAt: start, event: { kind: 'build', trackId: 'track' } })
  await commitVerifiedActivity(config, '111', start, { id: 'win-only', occurredAt: start, event: { kind: 'race', activities: ['win'] } }, true)
  expect(await flags()).toEqual({ firstDay: false, nextDay: false, daySeven: false })
  const first = verifiedWin('first-finish', start)
  const progress = await commitVerifiedActivity(config, '111', start, first)
  expect(publicProgress(progress)).not.toHaveProperty('raceMilestones')
  await commitVerifiedActivity(config, '111', start + day, first)
  expect(await flags()).toEqual({ firstDay: true, nextDay: false, daySeven: false })
  // Client event time falls just before the boundary. Acceptance time owns the window.
  await commitVerifiedActivity(config, '111', start + day, verifiedWin('next', start + day - 1))
  await ensurePaintLedger(config, '111', start + day)
  await commitVerifiedActivity(config, '111', start + 7 * day, verifiedWin('seventh', start + 7 * day))
  expect(await flags()).toEqual({ firstDay: true, nextDay: true, daySeven: true })
})

it('leaves untracked legacy profiles untracked even after accepted finishes', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  await initializeProgress(config, '111', now)
  const stored = fake.documents.get('111')
  if (!stored) throw new Error('Missing seeded profile')
  Reflect.deleteProperty(stored, 'raceMilestones')
  await commitVerifiedActivity(config, '111', now, verifiedWin('legacy-finish'))
  expect(await readProgress(config, '111')).not.toHaveProperty('raceMilestones')
})

it('rejects one stale concurrent cosmetic command rather than double spending', async () => {
  await initializeProgress(config, '111', now, legacy)
  const choose = (choice: string) => changeProgress(config, '111', current => {
    requireRevision(current, { expectedRevision: 1 })
    return equipPaint(current, { car: 'blue', choice })
  })
  const results = await Promise.allSettled([choose('violet'), choose('silver')])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  const stored = await readProgress(config, '111')
  expect(stored?.revision).toBe(2)
  const winner = stored?.ledger.paintGarage?.blue?.owned
  expect(winner).toHaveLength(1)
  const cost = winner?.[0] === 'violet' ? 30 : 15
  expect(stored?.ledger.balance).toBe(1600 - cost)
})

it('merges concurrent verified grants using ETag retries without losing ownership', async () => {
  await initializeProgress(config, '111', now)
  await Promise.all([
    commitVerifiedOutfit(config, '111', 'red:season-one'),
    commitVerifiedOutfit(config, '111', 'blue:season-one'),
  ])
  await commitVerifiedOutfit(config, '111', 'red:season-one')
  const stored = await readProgress(config, '111')
  expect(stored?.ownedOutfits.sort()).toEqual(['blue:season-one', 'red:season-one'])
  expect(stored?.revision).toBe(3)
})

const verifiedWin = (id: string, occurredAt = now) => ({ id, occurredAt, event: { kind: 'race', activities: ['finish', 'win'] } as const })
const season = { id: 'winter-test-v1', title: 'Test event', startsAt: now, endsAt: now + 14 * 86400000,
  activity: 'win', target: 2, outfitId: 'blue:winter-test' }

it('commits durable receipts and seasonal rewards atomically across concurrent requests', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')

  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', JSON.stringify([season]))
  await initializeProgress(config, '111', now)
  await Promise.all([
    commitVerifiedActivity(config, '111', now, verifiedWin('race-1')),
    commitVerifiedActivity(config, '111', now, verifiedWin('race-1')),
    commitVerifiedActivity(config, '111', now, verifiedWin('race-2')),
  ])
  const saved = await readProgress(config, '111')
  expect(saved?.revision).toBe(3)
  expect(saved?.seasonalProgress).toEqual([expect.objectContaining({ id: season.id, count: 2, completed: true })])
  expect(saved?.ownedOutfits).toEqual([season.outfitId])
  const evidence = [...fake.receipts.values()].filter(row => row.kind === 'reward-provenance')
  expect(evidence).toMatchObject([{
    userId: '111', sourceType: 'live-event', sourceId: `seasonal-quest:${season.id}`, grantedAt: now,
    items: [{ kind: 'outfit', rewardId: season.outfitId, quantity: 1 }],
  }])
  expect(fake.receipts.size).toBe(3)
  await commitVerifiedActivity(config, '111', now + 8 * 86400000, verifiedWin('race-1'))
  expect((await readProgress(config, '111'))?.revision).toBe(3)
  await expect(commitVerifiedActivity(config, '111', now + 86400000, verifiedWin('race-1', now + 86400000))).rejects.toThrow('different facts')
  await expect(commitVerifiedActivity(config, '111', now + 86400000, verifiedWin('old-race'))).rejects.toThrow('UTC day')
  expect(fake.receipts.size).toBe(3)
})

it('does not award activity or provenance to a player pending deletion', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  await initializeProgress(config, '111', FORGE_PASS.startsAt)
  const progress = fake.documents.get('111')
  if (!progress) throw new Error('Missing progress')
  fake.documents.set('111', { ...progress, accountDeletionRequestedAt: FORGE_PASS.startsAt } as typeof progress)
  await expect(commitVerifiedActivity(config, '111', FORGE_PASS.startsAt, verifiedWin('deleted', FORGE_PASS.startsAt))).rejects.toMatchObject({ status: 410 })
  expect(fake.receipts.size).toBe(0)
  expect((await readProgress(config, '111'))?.forgePass).toBeUndefined()
})

it('disables activity globally and uses the seasonal catalog when enabled', async () => {
  await initializeProgress(config, '111', now)
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  await expect(commitVerifiedActivity(config, '111', now, verifiedWin('race-1'))).rejects.toMatchObject({ status: 404 })
  expect(fake.receipts.size).toBe(0)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')

  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  await commitVerifiedActivity(config, '111', now, verifiedWin('race-1'))
  expect((await readProgress(config, '111'))?.ownedOutfits).toEqual([])
  expect((await readProgress(config, '111'))?.ledger.daily.counts.win).toBe(1)
  expect(fake.receipts.size).toBe(1)
})


it('creates one opening balance and preserves balances, revision and paint ownership during migration', async () => {
  const first = await initializeProgress(config, '111', now, legacy)
  const results = await Promise.all([ensurePaintLedger(config, '111', now), ensurePaintLedger(config, '111', now)])
  expect(results.map(result => result?.paintSequence)).toEqual([1, 1])
  expect(results[0]?.ledger).toEqual(first.ledger)
  expect(results[0]?.revision).toBe(first.revision)
  expect(fake.receipts.get('111:paint:opening')).toMatchObject({ type: 'opening-balance', delta: legacy.inventory, legacyImported: true })
  expect(fake.receipts.size).toBe(1)
})

it('commits one exact reward receipt across concurrent claims and retry after rollover', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  await initializeProgress(config, '111', now)
  await commitVerifiedActivity(config, '111', now, verifiedWin('race-ledger'))
  const before = await readProgress(config, '111')
  if (!before) throw new Error('Missing progress')
  const claim = { period: 'daily', periodId: before.ledger.daily.id, reward: 'win' } as const
  const command = { type: 'quest-reward', sourceId: `quest:daily:${claim.periodId}:win` } as const
  const redeem = (time: number) => changeProgressWithReceipt(config, '111', current => claimReward(current, time, claim), command, time)
  const [a, b] = await Promise.all([redeem(now), redeem(now)])
  expect(a.transaction).toEqual(b.transaction)
  expect(a.transaction?.sequence).toBe(2)
  expect(Object.values(a.transaction?.delta ?? {}).reduce((sum, value) => sum + value, 0)).toBe(10)
  expect((await redeem(now + 86400000)).transaction).toEqual(a.transaction)
  const saved = await readProgress(config, '111')
  expect(saved?.ledger.balance).toBe(10)
  expect(saved?.paintSequence).toBe(2)
})

it('records only a paid unlock and keeps free cosmetic changes outside the currency ledger', async () => {
  await initializeProgress(config, '111', now, legacy)
  const bought = await changeProgressWithReceipt(config, '111', current => equipPaint(current, { car: 'blue', choice: 'violet' }))
  expect(bought.transaction).toMatchObject({ type: 'paint-purchase', delta: { violet: -30 }, sequence: 2 })
  await changeProgress(config, '111', current => equipPaint(current, { car: 'blue', choice: 'factory' }))
  await changeProgress(config, '111', current => equipPaint(current, { car: 'blue', choice: 'violet' }))
  expect((await readProgress(config, '111'))?.paintSequence).toBe(2)
  expect((await readProgress(config, '111'))?.ledger.balance).toBe(1570)
  expect(fake.receipts.size).toBe(2)
})


it('returns descending history in bounded pages and never includes another player', async () => {
  await initializeProgress(config, '111', now)
  await ensurePaintLedger(config, '111', now)
  await initializeProgress(config, '222', now)
  await ensurePaintLedger(config, '222', now)
  for (let sequence = 2; sequence <= 30; sequence++) {
    const sourceId = `quest:daily:${sequence}:win`
    fake.receipts.set(`111:paint:${sourceId}`, { id: `paint:${sourceId}`, kind: 'paint-transaction', userId: '111',
      schemaVersion: 1, economyVersion: 1, type: 'quest-reward', sourceId, sequence, timestamp: now, delta: { cyan: 10 } })
  }
  const doc = fake.documents.get('111')
  if (!doc) throw new Error('Missing progress')
  doc.paintSequence = 30
  const first = await listPaintTransactions(config, '111', now)
  expect(first.items.map(tx => tx.sequence)).toEqual(Array.from({ length: 25 }, (_, i) => 30 - i))
  expect(first.nextBefore).toBe(6)
  const next = await listPaintTransactions(config, '111', now, first.nextBefore)
  expect(next.items.map(tx => tx.sequence)).toEqual([5, 4, 3, 2, 1])
  expect(next.nextBefore).toBeUndefined()
  expect(first.items.every(tx => !('userId' in tx))).toBe(true)
})


it('audits a captured ledger read-only and identifies a corrupted projection', async () => {
  await initializeProgress(config, '111', now, legacy)
  await changeProgressWithReceipt(config, '111', current => equipPaint(current, { car: 'blue', choice: 'violet' }), undefined, now + 1000)
  const before = structuredClone(fake.documents.get('111'))
  const valid = await inspectPaintWallet(config, '111')
  expect(valid).toMatchObject({ complete: true, matches: true, meanUnlockAgeMs: 0 })
  expect(fake.documents.get('111')).toEqual(before)
  const doc = fake.documents.get('111')
  if (!doc) throw new Error('Missing progress')
  doc.ledger = { ...doc.ledger, balance: doc.ledger.balance + 1,
    inventory: { ...doc.ledger.inventory, cyan: doc.ledger.inventory.cyan + 1 } }
  const audit = await inspectPaintWallet(config, '111')
  expect(audit).toMatchObject({ complete: true, matches: false, mismatchedColors: ['cyan'] })
  expect(await inspectPaintWallet(config, '222')).toBeNull()
})


it('keeps historical participation evidence but never delivers retired pending outfits', async () => {
  const start = Date.UTC(2026, 10, 30)
  const week = periodIds(start).weekly
  await recordWeeklyCupEntitlement(config, '111', week, start)
  await initializeProgress(config, '111', start)
  const later = start + 7 * 86400000
  expect(await deliverWeeklyCupEntitlement(config, '111', week, later)).toBeNull()
  expect(await reconcileRewardEntitlements(config, '111', later)).toMatchObject({ recovered: 0, pending: 0, failed: 0 })
  expect((await readProgress(config, '111'))?.ownedOutfits).toEqual([])
  expect(fake.receipts.get(`111:reward:cup:${week}`)).toMatchObject({ status: 'pending' })
  expect(await inspectRewardIntegrity(config, '111')).toMatchObject({ sampled: 1, pending: 0 })
})

it('archives an earned unclaimed quest before rollover and grants the original paint amount exactly once', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  await initializeProgress(config, '111', now)
  await commitVerifiedActivity(config, '111', now, verifiedWin('old-quest'))
  const later = now + 86400000
  await commitVerifiedActivity(config, '111', later, verifiedWin('new-quest', later))
  const source = `quest:daily:${periodIds(now).daily}:win`
  expect(fake.receipts.get(`111:reward:${source}`)).toMatchObject({ status: 'pending' })
  await Promise.all([reconcileRewardEntitlements(config, '111', later), reconcileRewardEntitlements(config, '111', later)])
  const stored = await readProgress(config, '111')
  expect(stored?.ledger.balance).toBe(10)
  expect(stored?.ledger.daily.claimed).toEqual([])
  expect(fake.receipts.get(`111:paint:${source}`)).toMatchObject({ timestamp: later, earnedAt: later - 1 })
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ complete: true, matches: true, totals: { issues: {} } })
  expect(await reconcileRewardEntitlements(config, '111', later)).toMatchObject({ recovered: 0, pending: 0 })
})

it('recovers a medal after interruption before rollover without changing legacy claims', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  await initializeProgress(config, '111', now)
  const id = periodIds(now).daily
  await recordArcadeQuest(config, '111', { kind: dailyArcadeGame(id), medal: true }, now)
  const later = now + DAY_MS
  // Copy the expired reward, then stop before actually rotating the ledger.
  await changeProgress(config, '111', current => current, undefined, later)
  await reconcileRewardEntitlements(config, '111', later)
  await reconcileRewardEntitlements(config, '111', later)
  const stored = await readProgress(config, '111')
  expect(stored?.ledger.balance).toBe(10)
  expect(stored?.ledger.daily).toMatchObject({ id, claimed: [], featured: { claimed: ['arcade'] } })
  expect(fake.receipts.get(`111:paint:quest:daily:${id}:arcade`)).toMatchObject({ earnedAt: later - 1 })
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true, totals: { issues: {} } })
})

it('converts atomically, deduplicates retries and rejects stale or locked exchanges', async () => {
  await initializeProgress(config, '111', now, { ...legacy, inventory: { ...legacy.inventory, cyan: 10 }, balance: 1510,
    paintGarage: { blue: { owned: ['cyan'], equipped: 'cyan' } } })
  const exchange = (color: string, expectedRevision: number) => {
    const command = decodePaintConversion({ car: 'blue', color, expectedRevision, expectedCost: 10 })
    return changeProgressWithReceipt(config, '111', current => exchangePaint(current, command),
      { type: 'paint-conversion', sourceId: command.sourceId }, now)
  }
  const results = await Promise.all([exchange('cyan', 1), exchange('cyan', 1)])
  expect(results[0].transaction).toEqual(results[1].transaction)
  expect(results[0].transaction).toMatchObject({ type: 'paint-conversion', delta: { cyan: -10, turquoise: 1 } })
  await expect(exchange('violet', 1)).rejects.toMatchObject({ status: 409 })
  await expect(exchange('cyan', 2)).rejects.toMatchObject({ status: 409 })
  await expect(exchange('violet', 2)).rejects.toMatchObject({ status: 409 })
  expect(() => decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 2 })).toThrow('Paint conversion price changed')
  expect(() => decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 2, expectedCost: 100 })).toThrow('Paint conversion price changed')
  const stored = await readProgress(config, '111')
  expect(stored?.ledger.inventory).toMatchObject({ cyan: 0, turquoise: 101, violet: 100 })
  expect(stored?.ledger.balance).toBe(1501)
  expect(stored?.revision).toBe(2)
  expect((await inspectPaintWallet(config, '111'))?.matches).toBe(true)
})

it.each([6, 10])('commits %i batches as one receipt and rejects a different stale exchange', async batches => {
  const cans = batches * 10
  await initializeProgress(config, '111', now, { ...legacy, inventory: { ...legacy.inventory, cyan: cans },
    balance: 1500 + cans, paintGarage: { blue: { owned: ['cyan'], equipped: 'cyan' } } })
  const exchange = (count: number) => {
    const command = decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, batches: count, expectedCost: count * 10 })
    return changeProgressWithReceipt(config, '111', current => exchangePaint(current, command),
      { type: 'paint-conversion', sourceId: command.sourceId }, now)
  }
  const [first, retry] = await Promise.all([exchange(batches), exchange(batches)])
  expect(first.transaction).toEqual(retry.transaction)
  expect(first.transaction).toMatchObject({ type: 'paint-conversion', delta: { cyan: -cans, turquoise: batches } })
  await expect(exchange(batches === 6 ? 10 : 6)).rejects.toMatchObject({ status: 409 })
  const stored = await readProgress(config, '111')
  expect(stored).toMatchObject({ revision: 2, ledger: { inventory: { cyan: 0, turquoise: 100 + batches }, balance: 1500 + batches } })
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true })
})

it('rejects an unaffordable batch without debiting or crediting any cans', async () => {
  await initializeProgress(config, '111', now, { ...legacy, inventory: { ...legacy.inventory, cyan: 59 },
    balance: 1559, paintGarage: { blue: { owned: ['cyan'], equipped: 'cyan' } } })
  const command = decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, batches: 6, expectedCost: 60 })
  await expect(changeProgressWithReceipt(config, '111', current => exchangePaint(current, command),
    { type: 'paint-conversion', sourceId: command.sourceId }, now))
    .rejects.toMatchObject({ status: 409 })
  expect(await readProgress(config, '111')).toMatchObject({ revision: 1, ledger: { inventory: { cyan: 59, turquoise: 100 }, balance: 1559 } })
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true })
})

it.each([null, 0, -1, 1.5, '6', Number.MAX_SAFE_INTEGER])('rejects invalid conversion batch count %s', batches => {
  expect(() => decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, batches, expectedCost: 60 }))
    .toThrow('Invalid paint conversion batch count')
})

it('requires the total confirmed cost for a batch', () => {
  expect(() => decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, batches: 6, expectedCost: 10 }))
    .toThrow('Paint conversion price changed')
  expect(() => decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, batches: 6, expectedCost: 60, extra: true }))
    .toThrow('Invalid paint conversion')
  expect(decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, expectedCost: 10 }).batches).toBe(1)
})

it('does not acknowledge a historical conversion as a new ten-can exchange', async () => {
  await initializeProgress(config, '111', now, { ...legacy, paintGarage: { blue: { owned: ['cyan'], equipped: 'cyan' } } })
  const historical = await changeProgressWithReceipt(config, '111', current => {
    const inventory = { ...current.ledger.inventory, cyan: 0, turquoise: 101 }
    return { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) } }
  }, { type: 'paint-conversion', sourceId: 'convert:blue:cyan:1' }, now)
  expect(historical.transaction?.delta).toEqual({ cyan: -100, turquoise: 1 })
  const command = decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, expectedCost: 10 })
  await expect(changeProgressWithReceipt(config, '111', current => exchangePaint(current, command),
    { type: 'paint-conversion', sourceId: command.sourceId }, now)).rejects.toMatchObject({ status: 409 })
  expect(await readProgress(config, '111')).toMatchObject({ revision: 2, ledger: { inventory: { cyan: 0, turquoise: 101 } } })
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true })
})

it('returns the exact conversion receipt when a competing request commits between receipt and progress reads', async () => {
  await initializeProgress(config, '111', now, { ...legacy, paintGarage: { blue: { owned: ['cyan'], equipped: 'cyan' } } })
  const command = decodePaintConversion({ car: 'blue', color: 'cyan', expectedRevision: 1, expectedCost: 10 })
  const economy = { type: 'paint-conversion', sourceId: command.sourceId } as const
  const exchange = () => changeProgressWithReceipt(config, '111', current => exchangePaint(current, command), economy, now)
  const originalItem = fake.item
  let intercepted = false
  let winner: Awaited<ReturnType<typeof exchange>> | undefined
  const spy = vi.spyOn(fake, 'item').mockImplementation((id, userId) => {
    const item = originalItem(id, userId)
    if (id !== `paint:${economy.sourceId}` || intercepted) return item
    intercepted = true
    return { ...item, read: async () => {
      try { return await item.read() }
      catch (error) {
        winner = await exchange()
        throw error
      }
    } }
  })
  try {
    const retry = await exchange()
    expect(winner?.transaction).toBeDefined()
    expect(retry.transaction).toEqual(winner?.transaction)
    expect(retry.progress.revision).toBe(2)
    expect(retry.progress.ledger.inventory).toMatchObject({ cyan: 90, turquoise: 101 })
  } finally { spy.mockRestore() }
})

it('persists XP atomically, preserves mastery through quest writes, and isolates accounts', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  await initializeProgress(config, '111', now)
  await initializeProgress(config, '222', now)
  const ticket = await authorizeDriverRace(config, '111', {
    course: 'v3:0123456789abcdef', masteryEligible: true, car: 'blue', difficulty: 'hard', mode: 'normal', personalGhost: false, tuningUsed: null,
  }, now)
  await expect(readDriverReceipt(config, '222', ticket.id)).rejects.toMatchObject({ status: 404 })
  const finish = { elapsedMs: 20_000, competitiveWin: true, recoveryFree: true, ghostBeaten: false }
  const results = await Promise.allSettled([
    recordDriverFinish(config, '111', ticket.id, finish, now + 25_000),
    recordDriverFinish(config, '111', ticket.id, finish, now + 25_000),
  ])
  expect(results.every(result => result.status === 'fulfilled')).toBe(true)
  const receipts = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  expect(receipts[0]).toEqual(receipts[1])
  await expect(recordDriverFinish(config, '111', ticket.id, { ...finish, competitiveWin: false }, now + 26_000))
    .rejects.toMatchObject({ status: 409 })
  expect(await readDriverReceipt(config, '111', ticket.id)).toMatchObject({ xp: 865, totalXp: 865, newStars: 3 })
  expect((await readProgress(config, '111'))?.ledger.balance).toBe(0)
  await recordDriverFinish(config, '111', ticket.id, finish, now + 27_000)
  expect((await readProgress(config, '111'))?.tuningUsage).toEqual([{ mode: 'race', car: 'blue', tuning: null, at: now + 25_000 }])
  expect((await readProgress(config, '222'))?.tuningUsage).toBeUndefined()
  await expect(claimDriverLevel(config, '111', 2, now + 25_000)).rejects.toMatchObject({ status: 409 })
  await expect(claimDriverLevel(config, '222', 1, now + 25_000)).rejects.toMatchObject({ status: 409 })
  await expect(claimDriverLevel(config, '111', 1, now + 25_000)).rejects.toMatchObject({ status: 409 })
  const second = await authorizeDriverRace(config, '111', {
    course: 'v3:0123456789abcdee', masteryEligible: true, car: 'blue', difficulty: 'hard', mode: 'normal', personalGhost: false,
  }, now + 30_000)
  await recordDriverFinish(config, '111', second.id, finish, now + 55_000)
  const claims = await Promise.all([claimDriverLevel(config, '111', 1, now + 55_000),
    claimDriverLevel(config, '111', 1, now + 55_000)])
  expect(claims[0].transaction).toEqual(claims[1].transaction)
  expect((await claimDriverLevel(config, '111', 1, now + 86400000)).transaction).toEqual(claims[0].transaction)
  expect((await readProgress(config, '111'))?.ledger.balance).toBe(5)
  expect((await readProgress(config, '111'))?.driverProgress?.claimedLevels).toEqual([1])
  expect((await readProgress(config, '222'))?.ledger.balance).toBe(0)
  expect(fake.receipts.get('111:paint:driver:level:1')).toMatchObject({
    type: 'driver-level-reward', driverLevels: { from: 0, to: 1 },
  })
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ complete: true, matches: true, totals: { issues: {} } })
  await commitVerifiedActivity(config, '111', now + 56_000, verifiedWin('unrelated-quest'))
  expect((await readProgress(config, '111'))?.driverProgress?.totalXp).toBe(1730)
  expect((await readProgress(config, '111'))?.tuningUsage).toEqual([{ mode: 'race', car: 'blue', tuning: null, at: now + 25_000 }])
  expect((await readProgress(config, '222'))?.driverProgress).toBeUndefined()
})

it('awards XP after the ordinary expiry for a long ten-lap race', async () => {
  await initializeProgress(config, '111', now)
  const minimumElapsedMs = 1_906_380 // Server duration bound for a 95,319-unit circuit over ten laps.
  const ticket = await authorizeDriverRace(config, '111', {
    course: 'v3:0123456789abcdef', masteryEligible: true, car: 'blue', difficulty: 'hard', mode: 'normal', personalGhost: false,
    minimumElapsedMs,
  }, now)
  expect(ticket.expiresAt).toBe(now + 9_831_900)
  expect((await readProgress(config, '111'))?.driverProgress?.active).toEqual(ticket)

  const elapsedMs = 2 * 60 * 60_000
  const finish = { elapsedMs, competitiveWin: true, recoveryFree: true, ghostBeaten: false }
  await expect(recordDriverFinish(config, '111', ticket.id, { ...finish, elapsedMs: minimumElapsedMs - 1 }, now + elapsedMs))
    .rejects.toMatchObject({ message: 'Invalid race duration.' })
  await expect(recordDriverFinish(config, '111', ticket.id, finish, now + elapsedMs - 1))
    .rejects.toMatchObject({ message: 'Invalid race duration.' })
  await expect(recordDriverFinish(config, '111', ticket.id, finish, now + elapsedMs))
    .resolves.toMatchObject({ raceId: ticket.id, xp: 865, details: { elapsedMs } })
  expect((await readProgress(config, '111'))?.driverProgress?.active).toBeUndefined()
})

it('preserves a legacy claim and its receipt across the rebalance and re-earning the level', async () => {
  await initializeProgress(config, '111', now)
  await changeProgress(config, '111', current => ({
    ...current, driverProgress: { totalXp: 2100, mastery: {}, receipts: [], legacyReactionLevel: 0 },
  }), undefined, now)
  const original = await claimDriverLevel(config, '111', 2, now)
  const stored = fake.documents.get('111')
  if (!stored) throw new Error('Missing test account.')
  // Simulate a pre-rebalance account: the same permanent receipt was earned under the old curve.
  fake.documents.set('111', { ...stored, driverProgress: {
    totalXp: 1650, mastery: {}, receipts: [], claimedLevels: [2],
  } })
  const downgraded = await readProgress(config, '111')
  expect(downgraded?.driverProgress).toMatchObject({ totalXp: 1650, claimedLevels: [2], legacyReactionLevel: 3 })
  const retry = await claimDriverLevel(config, '111', 2, now + 1)
  expect(retry.transaction).toEqual(original.transaction)
  expect(retry.progress.ledger.balance).toBe(10)
  await expect(claimDriverLevel(config, '111', 3, now + 1)).rejects.toMatchObject({ status: 409 })
  const ticket = await authorizeDriverRace(config, '111', {
    course: 'v3:0123456789abcdef', masteryEligible: true, car: 'blue', difficulty: 'hard', mode: 'normal', personalGhost: false,
  }, now + 30_000)
  await recordDriverFinish(config, '111', ticket.id, {
    elapsedMs: 20_000, competitiveWin: true, recoveryFree: true, ghostBeaten: false,
  }, now + 55_000)
  const regained = await claimDriverLevel(config, '111', 2, now + 56_000)
  expect(regained.transaction).toEqual(original.transaction)
  expect(regained.progress.ledger.balance).toBe(10)
  expect(regained.progress.driverProgress).toMatchObject({ totalXp: 2515, claimedLevels: [2], legacyReactionLevel: 3 })
})

it('remembers versioned consent per account without adding paint transactions', async () => {
  await initializeProgress(config, '111', now, legacy)
  await initializeProgress(config, '222', now, legacy)
  const accept = (time: number) => changeProgress(config, '111', current => acceptCommunityPolicy(current, COMMUNITY_POLICY_VERSION, time), undefined, time)
  const first = await accept(now)
  expect(first.communityPolicyAcceptance).toEqual({ version: COMMUNITY_POLICY_VERSION, acceptedAt: now })
  expect((await accept(now + 1000)).revision).toBe(first.revision)
  await changeProgress(config, '111', current => equipPaint(current, { car: 'blue', choice: 'violet' }))
  expect((await readProgress(config, '111'))?.communityPolicyAcceptance).toEqual(first.communityPolicyAcceptance)
  expect((await readProgress(config, '222'))?.communityPolicyAcceptance).toBeUndefined()
  await expect(changeProgress(config, '111', current => acceptCommunityPolicy(current, 'obsolete', now))).rejects.toThrow(/community rules/i)
})

it('overlaps the two read-only reward integrity listings', async () => {
  await initializeProgress(config, '111', now)
  let entered = 0
  let release: (() => void) | undefined
  const gate = new Promise<void>(resolve => { release = resolve })
  fake.rewardReadGate.wait = async () => { entered++; await gate }
  const pending = inspectRewardIntegrity(config, '111', false, now)
  try {
    await vi.waitFor(() => expect(entered).toBe(2))
  } finally {
    release?.()
    fake.rewardReadGate.wait = undefined
  }
  expect(await pending).toMatchObject({ sampled: 0, pending: 0, inventoryRevision: 1 })
})

it('commits eligible live race progress and exactly one concurrent paint reward in the account partition', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const event: LiveEvent = {
    id: '12345678-1234-4234-8234-123456789abc', title: 'Red Fury', startsAt: now,
    challenge: { objective: 'finish', car: 'red', target: 2, durationHours: 72, rewardColor: 'gold', rewardCount: 1 },
  }
  const snapshotId = 'frozen-audience'
  const expiresAt = now + 90 * 86400000
  await fake.create({ id: 'audience-chunk', userId: ANNOUNCEMENT_PARTITION, kind: 'announcement-audience',
    snapshotId, members: [audienceMember('111')], expiresAt })
  await fake.create({ id: event.id, userId: ANNOUNCEMENT_PARTITION, kind: 'admin-announcement',
    snapshotId, state: 'sent', createdAt: now, expiresAt, title: event.title, challenge: event.challenge })
  await initializeProgress(config, '111', now)
  await initializeProgress(config, '222', now)
  const race = (id: string, car: 'red' | 'blue') => ({ id, occurredAt: now, event: { kind: 'race', car, activities: ['finish'] } as const })
  await commitVerifiedActivity(config, '111', now, race('wrong-car', 'blue'))
  await commitVerifiedActivity(config, '222', now, race('excluded', 'red'))
  await Promise.all([
    commitVerifiedActivity(config, '111', now, race('red-1', 'red')),
    commitVerifiedActivity(config, '111', now, race('red-1', 'red')),
  ])
  expect((await readProgress(config, '111'))?.liveEventProgress?.[0]?.count).toBe(1)
  expect((await readProgress(config, '222'))?.liveEventProgress).toBeUndefined()
  await expect(claimLiveEventReward(config, '111', event, now)).rejects.toThrow('not complete')
  await commitVerifiedActivity(config, '111', now, race('red-2', 'red'))
  const results = await Promise.all([
    claimLiveEventReward(config, '111', event, now),
    claimLiveEventReward(config, '111', event, now),
  ])
  expect(results.map(result => result.transaction.id)).toEqual([`paint:event:${event.id}`, `paint:event:${event.id}`])
  expect((await readProgress(config, '111'))?.ledger.inventory.gold).toBe(1)
  expect((await readProgress(config, '111'))?.liveEventProgress?.[0]?.claimed).toBe(true)
})

it('retains gifted card metadata through later inventory updates without creating a Cup award', async () => {
  await initializeProgress(config, '111', now, legacy)
  const reward = { outfitId: 'blue:s1-legendary', label: 'Legendary racer card', rarity: 'Legendary' } as const
  await changeProgress(config, '111', current => ({ ...current, ownedOutfits: [reward.outfitId], giftedAvatarRewards: [reward] }), undefined, now)
  await changeProgress(config, '111', current => equipPaint(current, { car: 'blue', choice: 'violet' }), undefined, now)
  const stored = await readProgress(config, '111')
  expect(stored?.giftedAvatarRewards).toEqual([reward])
  expect(stored?.ownedOutfits).toEqual([reward.outfitId])
  expect(stored?.racerCards).toBeUndefined()
  expect(stored?.weeklyCupXp).toBeUndefined()
})

it('keeps guest quest progress while deferring seasonal avatars until the same ID is registered', async () => {
  const guest = `guest_${'a'.repeat(32)}`
  const identity = { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: now, _etag: 'identity' }
  fake.receipts.set(`${guest}:guest-identity`, identity)
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', JSON.stringify([season]))
  await initializeProgress(config, guest, now)
  await commitVerifiedActivity(config, guest, now, verifiedWin('guest-win'))
  const guestProgress = await readProgress(config, guest)
  expect(guestProgress?.firstSyncedAt).toBe(now)
  expect(guestProgress?.raceMilestones).toEqual({ firstDay: true, nextDay: false, daySeven: false })
  expect(guestProgress?.ledger.daily.counts.win).toBe(1)
  expect(guestProgress?.seasonalProgress).toBeUndefined()
  expect(guestProgress?.ownedOutfits).toEqual([])
  await expect(commitVerifiedOutfit(config, guest, season.outfitId)).rejects.toMatchObject({ status: 403 })
  fake.receipts.set(`${guest}:guest-identity`, { ...identity, kind: 'registered', linkSubject: '123' })
  fake.receipts.set('123:google-identity', { id: 'google-identity', userId: '123', playerId: guest, state: 'bound', _etag: 'binding' })
  await initializeProgress(config, guest, now + 1)
  await commitVerifiedActivity(config, guest, now, verifiedWin('registered-win-1'))
  await commitVerifiedActivity(config, guest, now, verifiedWin('registered-win-2'))
  expect(await readProgress(config, guest)).toMatchObject({
    firstSyncedAt: now,
    raceMilestones: { firstDay: true, nextDay: false, daySeven: false },
    seasonalProgress: [expect.objectContaining({ count: 2, completed: true })],
    ownedOutfits: [season.outfitId],
  })
})

it('records activity only in the successful guest gameplay transaction', async () => {
  const guest = `guest_${'b'.repeat(32)}`
  const key = `${guest}:guest-identity`
  fake.receipts.set(key, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: now - 1, _etag: 'identity' })
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  await initializeProgress(config, guest, now)
  await commitVerifiedActivity(config, guest, now, verifiedWin('guest-activity'), true)
  expect(fake.receipts.get(key)?.lastActiveAt).toBe(now)
  const progress = await readProgress(config, guest)
  fake.receipts.set(key, { ...fake.receipts.get(key), state: 'purging', _etag: 'claimed' })
  await expect(commitVerifiedActivity(config, guest, now + 1, verifiedWin('after-claim', now + 1), true)).rejects.toMatchObject({ status: 401 })
  expect(await readProgress(config, guest)).toEqual(progress)
  expect(fake.receipts.has(`${guest}:activity:after-claim`)).toBe(false)
})

it('does not commit progress when cleanup wins after identity was observed', async () => {
  const guest = `guest_${'c'.repeat(32)}`
  fake.receipts.set(`${guest}:guest-identity`, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: now - 1, _etag: 'identity' })
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_EVENT_CATALOG', '[]')
  await initializeProgress(config, guest, now)
  const before = await readProgress(config, guest)
  fake.race.claimBeforeBatch = true
  await expect(commitVerifiedActivity(config, guest, now, verifiedWin('racing-cleanup'), true)).rejects.toMatchObject({ status: 401 })
  expect(await readProgress(config, guest)).toEqual(before)
  expect([...fake.receipts.values()].filter(row => row.userId === guest && row.kind === 'activity-receipt')).toEqual([])
})

it('does not initialize guest inventory after cleanup wins admission', async () => {
  const guest = `guest_${'d'.repeat(32)}`
  fake.receipts.set(`${guest}:guest-identity`, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: now - 1, _etag: 'identity' })
  fake.race.claimBeforeBatch = true
  await expect(initializeProgress(config, guest, now)).rejects.toMatchObject({ status: 401 })
  expect(fake.documents.has(guest)).toBe(false)
})

const DAY_MS = 86_400_000
const firstSpin = { seasonId: FORGE_PASS.id, day: 1, lane: 'founder' } as const

async function completeDailySet(userId: string, time: number) {
  const race = (id: string, activities: readonly ('win' | 'finish' | 'ghost' | 'multiplayer')[]) =>
    commitVerifiedActivity(config, userId, time, { id: `${id}-${time}`, occurredAt: time, event: { kind: 'race', activities } })
  await race('friends', ['finish', 'multiplayer'])
  await race('solo', ['finish', 'win'])
  await race('ghost', ['finish', 'ghost'])
  return commitVerifiedActivity(config, userId, time, {
    id: `editor-${time}`, occurredAt: time, event: { kind: 'build', trackId: `track-${time}` },
  })
}

it('enrolls a weekly-only Arcade medal once and grants the daily level only after the daily objective', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const start = FORGE_PASS.startsAt
  const periodId = periodIds(start).daily
  expect(dailyArcadeGame(periodId)).toBe('time-bomb')
  const initial = await initializeProgress(config, '111', start)
  const submitWeekly = () => recordArcadeQuest(config, '111', { kind: 'coin-rush', medal: true }, start)
  await Promise.all([submitWeekly(), submitWeekly()])
  const enrolled = await readProgress(config, '111')
  expect(enrolled?.forgePass).toEqual({ seasonId: FORGE_PASS.id, days: [], spins: [] })
  expect(enrolled?.ledger.daily).toEqual(initial.ledger.daily)
  expect(enrolled?.ledger.weekly.featured?.medals).toEqual(['coin-rush'])
  const welcomeGrants = () => [...fake.receipts.values()].filter(row => row.sourceId === `forge-slot:${FORGE_PASS.id}:0:founder`)
  expect(welcomeGrants()).toMatchObject([{ items: [{ kind: 'reaction', rewardId: 'happy-santa', quantity: 1 }] }])
  await submitWeekly()
  expect(await readProgress(config, '111')).toEqual(enrolled)

  const beforeDaily = await commitVerifiedActivity(config, '111', start, {
    id: 'friends', occurredAt: start, event: { kind: 'race', activities: ['finish', 'win', 'multiplayer', 'ghost'] },
  })
  expect(beforeDaily.forgePass?.days).toEqual([])
  await recordArcadeQuest(config, '111', { kind: 'time-bomb', medal: true }, start)
  const completed = await readProgress(config, '111')
  expect(completed?.forgePass?.days).toEqual([periodId])
  expect(completed?.ledger.daily.featured?.medals).toEqual(['time-bomb'])
  expect(completed?.ledger.weekly.featured?.medals).toEqual(['coin-rush', 'time-bomb'])
  expect(welcomeGrants()).toHaveLength(1)
})

it('enrolls a newly registered Arcade player without crediting objectives completed while a guest', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const guest = `guest_${'a'.repeat(32)}`
  const start = FORGE_PASS.startsAt
  const identity = { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: start, _etag: 'identity' }
  fake.receipts.set(`${guest}:guest-identity`, identity)
  await initializeProgress(config, guest, start)
  const guestProgress = await completeDailySet(guest, start)
  expect(guestProgress.forgePass).toBeUndefined()
  await expect(verifiedQuestSeason(config, guest, start)).resolves.toBeUndefined()

  fake.receipts.set(`${guest}:guest-identity`, { ...identity, kind: 'registered', linkSubject: '123' })
  fake.receipts.set('123:google-identity', { id: 'google-identity', userId: '123', playerId: guest, state: 'bound', _etag: 'binding' })
  await recordArcadeQuest(config, guest, { kind: 'coin-rush', medal: true }, start)
  const enrolled = await readProgress(config, guest)
  expect(enrolled?.forgePass).toEqual({ seasonId: FORGE_PASS.id, days: [], spins: [] })
  expect(enrolled?.ledger.daily).toEqual(guestProgress.ledger.daily)
  expect(enrolled?.ledger.weekly.featured?.medals).toEqual(['coin-rush'])
})

it('grants the fourth daily objective and the Arcade milestone once across concurrent medals', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const start = FORGE_PASS.startsAt
  const periodId = periodIds(start).daily
  const evidence = { kind: dailyArcadeGame(periodId), medal: true }
  await initializeProgress(config, '111', start)
  await commitVerifiedActivity(config, '111', start, {
    id: 'friends', occurredAt: start, event: { kind: 'race', activities: ['finish', 'win', 'multiplayer', 'ghost'] },
  })
  const submit = () => recordArcadeQuest(config, '111', evidence, start)
  await Promise.all([submit(), submit()])
  const player = await readProgress(config, '111')
  expect(player?.forgePass?.days).toEqual([periodId])
  expect(player?.ledger.weekly.featured?.medals).toEqual([evidence.kind])
  expect(player?.ownedOutfits).toEqual([winterCardOutfit('blue', 'Common')])
  const claim = { period: 'daily', periodId, reward: 'arcade' } as const
  const result = await changeProgressWithReceipt(config, '111', current => claimReward(current, start, claim),
    { type: 'quest-reward', sourceId: `quest:daily:${periodId}:arcade` }, start)
  expect(questClaimed(result.progress.ledger.daily, 'arcade')).toBe(true)
  expect(result.progress.ledger.balance).toBe(10)
  await submit()
  expect((await readProgress(config, '111'))?.ledger).toEqual(result.progress.ledger)
})

it('grants Winter Legends at four daily quests and the paint bonus at five', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const start = FORGE_PASS.startsAt
  await initializeProgress(config, '111', start - DAY_MS)
  expect((await completeDailySet('111', start - DAY_MS)).forgePass).toBeUndefined()
  const joined = await commitVerifiedActivity(config, '111', start, verifiedWin('first', start))
  expect(joined.forgePass).toEqual({ seasonId: FORGE_PASS.id, days: [], spins: [] })
  expect(joined.ownedOutfits).toEqual([])
  expect([...fake.receipts.values()].filter(row => row.kind === 'reward-provenance')).toMatchObject([{
    userId: '111', sourceType: 'season-pass', seasonId: FORGE_PASS.id, grantedAt: start,
    items: [{ kind: 'reaction', rewardId: 'happy-santa', quantity: 1 }],
  }])
  const two = await commitVerifiedActivity(config, '111', start, {
    id: 'multiplayer', occurredAt: start, event: { kind: 'race', activities: ['finish', 'multiplayer'] },
  })
  expect(two.forgePass?.days).toEqual([])
  const three = await commitVerifiedActivity(config, '111', start, {
    id: 'third-finish', occurredAt: start, event: { kind: 'race', activities: ['finish'] },
  })
  expect(three.forgePass?.days).toEqual([])
  expect(three.ownedOutfits).toEqual([])
  const dayOne = await commitVerifiedActivity(config, '111', start, {
    id: 'beat-ghost', occurredAt: start, event: { kind: 'race', activities: ['finish', 'ghost'] },
  })
  expect(isRewardComplete(dayOne.ledger.daily, 'daily', 'bonus')).toBe(false)
  expect(dayOne.forgePass?.days).toEqual([periodIds(start).daily])
  expect(dayOne.ledger.daily.claimed).toEqual([])
  expect(dayOne.ownedOutfits).toEqual([winterCardOutfit('blue', 'Common')])
  expect(isRewardComplete((await completeDailySet('111', start)).ledger.daily, 'daily', 'bonus')).toBe(true)
  const extra = await commitVerifiedActivity(config, '111', start, verifiedWin('extra', start))
  expect(extra.forgePass).toEqual(dayOne.forgePass)
  for (let day = 2; day < FORGE_PASS.levels; day++) await completeDailySet('111', start + day * DAY_MS)
  const nineteen = await readProgress(config, '111')
  expect(nineteen?.forgePass?.days).toHaveLength(19)
  expect(nineteen?.sleighSkin).toBeUndefined()
  const finished = await completeDailySet('111', FORGE_PASS.endsAt - 1)
  expect(finished.forgePass?.days).toHaveLength(20)
  expect(finished.sleighSkin).toBe('owned')
  expect(finished.racerCards).toBeUndefined()
  expect(finished.ownedOutfits).toHaveLength(8)
  const grants = [...fake.receipts.values()].filter(row => row.kind === 'reward-provenance')
  expect(grants).toHaveLength(41)
  expect(new Set(grants.map(row => row.id)).size).toBe(41)
  expect(grants).toEqual(expect.arrayContaining([
    expect.objectContaining({ sourceId: `forge-slot:${FORGE_PASS.id}:20:founder`, items: [{ kind: 'skin', rewardId: SLEIGH_SKIN_ID, quantity: 1 }] }),
  ]))
  expect(publicProgress(finished).avatarRewards).toContainEqual(expect.objectContaining({ outfitId: winterCardOutfit('yellow', 'Legendary'), rarity: 'Legendary' }))
  expect((await completeDailySet('111', FORGE_PASS.endsAt)).forgePass).toEqual(finished.forgePass)
  await initializeProgress(config, '222', FORGE_PASS.endsAt)
  expect((await completeDailySet('222', FORGE_PASS.endsAt)).forgePass).toBeUndefined()
})

it('preserves both credits when a daily set and a Weekly Cup finish update the account together', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const now = FORGE_PASS.startsAt
  const { daily, weekly } = periodIds(now)
  await initializeProgress(config, '111', now)
  await commitVerifiedActivity(config, '111', now, {
    id: 'daily-win', occurredAt: now, event: { kind: 'race', activities: ['finish', 'win', 'multiplayer'] },
  })
  await commitVerifiedActivity(config, '111', now, {
    id: 'daily-build', occurredAt: now, event: { kind: 'build', trackId: 'new-track' },
  })
  await Promise.all([
    commitVerifiedActivity(config, '111', now, {
      id: 'daily-ghost', occurredAt: now, event: { kind: 'race', activities: ['finish', 'ghost'] },
    }),
    changeProgress(config, '111', current => grantWeeklyCupRewards(current, weekly, now), undefined, now),
  ])
  const progress = await readProgress(config, '111')
  expect(progress?.forgePass).toMatchObject({ days: [daily], cups: [weekly] })
  expect(progress?.ownedOutfits).toEqual([winterCardOutfit('blue', 'Common')])
  const grants = [...fake.receipts.values()].filter(row => row.kind === 'reward-provenance')
  expect(grants.filter(row => row.sourceType === 'season-pass')).toHaveLength(5)
  const cupGrants = grants.filter(row => row.sourceType === 'cup')
  expect(cupGrants).toMatchObject([{
    sourceId: `cup:${weekly}:xp:completion`,
    items: [{ kind: 'xp', rewardId: 'career:xp', quantity: 250 }],
  }])
  // The nominal Cup ending at the opening instant is not a championship Cup.
  expect(cupGrants[0]).not.toHaveProperty('seasonId')
})

it('keeps a guest’s normal daily progress without granting registered Forge rewards', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const guest = `guest_${'e'.repeat(32)}`
  const start = FORGE_PASS.startsAt
  fake.receipts.set(`${guest}:guest-identity`, { id: 'guest-identity', userId: guest, kind: 'guest', state: 'active', lastActiveAt: start, _etag: 'identity' })
  await initializeProgress(config, guest, start)
  const player = await completeDailySet(guest, start)
  expect(player.forgePass).toBeUndefined()
  expect(player.ownedOutfits).toEqual([])
  expect(player.ledger.daily.counts.finish).toBe(3)
})

it('commits one paint can per Cup-earned spin with a replayable receipt, including concurrent claims after expiry', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const start = FORGE_PASS.startsAt
  await initializeProgress(config, '111', start)
  const roll = (spin: Record<string, unknown>) => claimForgeSpin(config, '111', spin, FORGE_PASS.endsAt, 'green')
  await expect(roll(firstSpin)).rejects.toMatchObject({ status: 409 })
  const week = periodIds(start).weekly
  const advanced = await changeProgress(config, '111', current => grantWeeklyCupRewards(current, week, start), undefined, start)
  expect(advanced.ownedOutfits).toEqual([winterCardOutfit('blue', 'Common')])
  expect(advanced.forgePass?.days).toEqual([])
  expect(advanced.forgePass?.cups).toEqual([week])
  for (const invalid of [{ ...firstSpin, lane: 'free' }, { ...firstSpin, day: 0 }, { ...firstSpin, day: 1.1 },
    { ...firstSpin, seasonId: 'wrong' }, { ...firstSpin, color: 'gold' }, { ...firstSpin, lane: 'premium' }]) {
    await expect(roll(invalid)).rejects.toMatchObject({ status: 400 })
  }
  await expect(roll({ ...firstSpin, day: 2 })).rejects.toMatchObject({ status: 409 })
  const [first, concurrent] = await Promise.all([roll(firstSpin), roll(firstSpin)])
  expect(concurrent.transaction).toEqual(first.transaction)
  const retry = await roll(firstSpin)
  expect(retry.transaction).toEqual(first.transaction)
  expect(retry.transaction.sourceId).toBe(forgeSpinSourceId(firstSpin))
  const { progress } = retry
  const [spin] = progress.forgePass?.spins ?? []
  expect(progress.forgePass?.spins).toHaveLength(1)
  expect(retry.transaction.delta).toEqual({ [spin.color]: 1 })
  expect(progress.ledger.balance).toBe(1)
  expect(progress.ledger.inventory[spin.color]).toBe(1)
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true, scanned: 2 })
})

async function batchSpins() {
  const start = FORGE_PASS.startsAt
  await initializeProgress(config, '111', start)
  const day = periodIds(start).daily
  await changeProgress(config, '111', current => ({
    ...current, forgePass: { seasonId: FORGE_PASS.id, days: Array.from({ length: 19 }, (_, index) => day + index), spins: [] },
  }), undefined, start)
  const spins: ForgeSpin[] = []
  for (let day = 1; day <= 19; day++) {
    for (const lane of ['free', 'founder'] as const) {
      if (forgeReward(day, lane)?.kind === 'spin') spins.push({ seasonId: FORGE_PASS.id, day, lane })
    }
  }
  return spins
}

it('atomically commits ten individual receipts and safely replays concurrent batches', async () => {
  const spins = (await batchSpins()).slice(0, 10)
  const roll = () => claimForgeSpinBatch(config, '111', { spins }, FORGE_PASS.endsAt, 'green')
  const [first, concurrent] = await Promise.all([roll(), roll()])
  expect(concurrent.transactions).toEqual(first.transactions)
  expect((await roll()).transactions).toEqual(first.transactions)
  expect(first.transactions.map(tx => tx.sourceId)).toEqual(spins.map(forgeSpinSourceId))
  expect(first.transactions.map(tx => tx.sequence)).toEqual(Array.from({ length: 10 }, (_, index) => index + 2))
  expect(first.progress.forgePass?.spins).toHaveLength(10)
  expect(first.progress.ledger.balance).toBe(10)
  for (const tx of first.transactions) expect(Object.values(tx.delta)).toEqual([1])
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true, scanned: 11 })
})

it('rejects invalid, locked and partially spent batches without changing the wallet', async () => {
  const available = await batchSpins()
  const spins = available.slice(0, 10)
  const roll = (value: unknown) => claimForgeSpinBatch(config, '111', { spins: value }, FORGE_PASS.endsAt, 'green')
  await expect(roll(spins.slice(1))).rejects.toMatchObject({ status: 400 })
  await expect(roll([...spins.slice(0, 9), spins[0]])).rejects.toMatchObject({ status: 400 })
  await expect(roll([...spins.slice(0, 9), { ...spins[9], color: 'gold' }])).rejects.toMatchObject({ status: 400 })
  await expect(roll([...spins.slice(0, 9), { seasonId: FORGE_PASS.id, day: 20, lane: 'free' }])).rejects.toMatchObject({ status: 409 })
  expect((await readProgress(config, '111'))?.ledger.balance).toBe(0)
  const first = spins[0]
  if (!first) throw new Error('Missing spin')
  await claimForgeSpin(config, '111', { ...first }, FORGE_PASS.endsAt, 'green')
  await expect(roll(spins)).rejects.toMatchObject({ status: 409 })
  expect((await readProgress(config, '111'))?.forgePass?.spins).toHaveLength(1)
  expect(await inspectPaintWallet(config, '111')).toMatchObject({ matches: true, scanned: 2 })
})


it('persists and replays an archived published season spin without changing Winter', async () => {
  const season: SeasonDefinition = { ...winterSeason, id: 'a2d5c52b-4f05-4d80-9fa1-84a1f093a1ca',
    revision: 1, title: 'Circuit', startsAt: FORGE_PASS.endsAt,
    endsAt: FORGE_PASS.endsAt + 28 * 86_400_000, weeks: [20843, 20850, 20857, 20864] }
  await initializeProgress(config, '111', season.startsAt)
  await changeProgress(config, '111', current => advanceForgePassFromCup(current, 20843, season.startsAt, season),
    undefined, season.startsAt)
  const spin = { seasonId: season.id, day: 1, lane: 'founder' } as const
  const roll = () => claimForgeSpin(config, '111', { ...spin }, season.endsAt, 'green')
  const first = await roll()
  const replay = await roll()
  expect(replay.transaction).toEqual(first.transaction)
  expect(first.transaction.sourceId).toBe(forgeSpinSourceId(spin))
  expect(replay.progress.forgePass).toBeUndefined()
  expect(replay.progress.seasonPasses?.[0]?.progress.spins).toHaveLength(1)
  expect(replay.progress.ledger.balance).toBe(1)
})
