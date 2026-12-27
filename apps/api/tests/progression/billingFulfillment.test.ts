import type { OperationInput } from '@azure/cosmos'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FORGE_PASS } from '../../../../src/domain/progression/forgePass.js'
import { newSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { SEASON_PARTITION, SEASON_REGISTRY_ID, SEASON_REGISTRY_KIND } from '../../src/admin/seasons/registry.js'
import { playerSeason, type Product } from '../../src/billing/catalog.js'
import { fulfill } from '../../src/billing/fulfillment.js'
import { OWNER_TEST_PRODUCT_ID } from '../../src/billing/ownerTrial.js'
import { grantWeeklyCupRewards } from '../../src/cups/weeklyCupXp.js'
import { claimForgeSpin } from '../../src/progression/forgeSpin.js'
import { createProgress, playerSeasonPass } from '../../src/progression/progress.js'
import { changeFencedProgress, readProgress } from '../../src/progression/repository.js'

type Row = Record<string, unknown> & { id: string; userId: string; _etag?: string }

const rows = new Map<string, Row>()
const storage = { nextEtag: 0, loseResponse: false, beforeBatch: undefined as (() => void) | undefined }

function rowKey(userId: string, id: string): string {
  return `${userId}:${id}`
}

function write(row: Row): void {
  rows.set(rowKey(row.userId, row.id), { ...structuredClone(row), _etag: String(++storage.nextEtag) })
}

function item(id: string, userId: string) {
  return { read: async () => ({ resource: structuredClone(rows.get(rowKey(userId, id))) }) }
}

function patchBatchRow(operation: Extract<OperationInput, { operationType: 'Patch' }>, userId: string) {
  const existing = rows.get(rowKey(userId, operation.id))
  if (!existing || operation.ifMatch !== existing._etag) return { row: existing, status: 412 }
  const patch = Array.isArray(operation.resourceBody) ? operation.resourceBody : operation.resourceBody.operations
  const row = { ...existing }
  for (const change of patch) {
    if (change.op !== 'set') throw new Error('Unexpected test patch.')
    row[change.path.slice(1)] = change.value
  }
  return { row, status: 0 }
}

function batchRow(operation: OperationInput, userId: string) {
  if (operation.operationType === 'Patch') return patchBatchRow(operation, userId)
  if (operation.operationType !== 'Create' && operation.operationType !== 'Replace') {
    throw new Error('Unexpected transactional operation.')
  }
  const row = operation.resourceBody
  if (typeof row?.id !== 'string' || row.userId !== userId) throw new Error('Wrong player partition.')
  const existing = rows.get(rowKey(userId, row.id))
  const status = operation.operationType === 'Create' ? (existing ? 409 : 0)
    : existing && 'ifMatch' in operation && operation.ifMatch === existing._etag ? 0 : 412
  return { row: { ...row, id: row.id, userId }, status }
}

async function batch(operations: OperationInput[], userId: string) {
  const first = operations[0]
  if (first?.operationType === 'Create' && first.resourceBody?.kind === 'session-observation') {
    return { result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': 'test-observation' } }
  }
  storage.beforeBatch?.()
  const changes = operations.map(operation => batchRow(operation, userId))
  if (changes.some(change => change.status)) {
    return { result: changes.map(change => ({ statusCode: change.status || 424 })) }
  }
  for (const { row } of changes) if (row) write(row)
  if (storage.loseResponse) throw new Error('Response lost after commit.')
  return { result: changes.map(() => ({ statusCode: 200 })) }
}

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item, items: { batch } }),
}))

const config = { cosmosEndpoint: 'https://billing.test/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const userId = '111'
const guestId = 'guest_0123456789abcdef0123456789abcdef'
const SEASON_ID = 'a2d5c52b-4f05-4d80-9fa1-84a1f093a1ca'
const WEEK_MS = 7 * 86_400_000
const FIRST_WEEK = 20843
const SECOND_WEEK = FIRST_WEEK + 7
const THIRD_WEEK = SECOND_WEEK + 7

function premiumDefinition(): SeasonDefinition {
  const base = newSeason(SEASON_ID)
  const startsAt = FORGE_PASS.endsAt
  return { ...base, revision: 1, title: 'Circuit', startsAt, endsAt: startsAt + 4 * WEEK_MS,
    weeks: [FIRST_WEEK, SECOND_WEEK, THIRD_WEEK, THIRD_WEEK + 7], advanced: true,
    welcome: { kind: 'reaction', id: 'happy-santa' },
    free: base.free.map((_, index) => index === 1 ? { kind: 'card', car: 'blue', rarity: 'Common' } : { kind: 'spin' }),
    founder: base.founder.map((_, index) => index === 0 ? { kind: 'card', car: 'red', rarity: 'Legendary' } : { kind: 'spin' }),
  }
}

const season = premiumDefinition()
const now = season.startsAt + 10_000
const premiumProduct: Product = {
  id: 'circuit-premium', stripePriceId: 'price_circuit', playProductId: 'circuit_premium', kind: 'premium', seasonId: SEASON_ID,
}
const coinProduct: Product = {
  id: 'coins-small', stripePriceId: 'price_small', playProductId: 'coins_small', kind: 'coins', coins: 75,
}
const premiumPayment = { userId, product: premiumProduct, provider: 'play', reference: 'play-premium-token', purchasedAt: now } as const
const coinPayment = { userId, product: coinProduct, provider: 'stripe', reference: 'cs_coin_purchase', purchasedAt: now } as const
const freeSeason = playerSeason(season, false, [premiumProduct])

function seedProgress(owner = userId, firstSyncedAt = season.startsAt): void {
  write({ ...createProgress(owner, firstSyncedAt), firstSyncedAt })
}

function receipts(kind: string) {
  return [...rows.values()].filter(row => row.kind === kind && row.userId === userId)
}

function seasonSourceIds() {
  return receipts('reward-provenance').flatMap(row => row.seasonId === SEASON_ID ? [row.sourceId] : []).sort()
}

async function creditCup(week: number) {
  const proof = { id: `cup-proof:${week}`, userId }
  write(proof)
  const saved = rows.get(rowKey(userId, proof.id))
  if (!saved?._etag) throw new Error('Expected current Cup proof.')
  const guard: OperationInput = { operationType: 'Replace', id: saved.id, ifMatch: saved._etag, resourceBody: proof }
  return changeFencedProgress(config, userId, current => grantWeeklyCupRewards(current, week, now, undefined, freeSeason),
    async () => guard, { now })
}

beforeEach(() => {
  rows.clear()
  storage.beforeBatch = undefined
  storage.loseResponse = false
  vi.setSystemTime(now)
  write({ id: SEASON_REGISTRY_ID, userId: SEASON_PARTITION, kind: SEASON_REGISTRY_KIND, ttl: -1,
    records: [{ state: 'published', definition: season }], audit: [] })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

it('credits a coin pack and commits one immutable receipt on concurrent delivery and replay', async () => {
  seedProgress()
  await Promise.all([fulfill(config, coinPayment), fulfill(config, coinPayment)])
  await fulfill(config, coinPayment)
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, shop: { coins: 75 } })
  expect(receipts('billing-receipt')).toEqual([expect.objectContaining({
    id: expect.stringMatching(/^billing:stripe:[0-9a-f]{64}$/), userId, provider: 'stripe', productId: coinProduct.id,
    grantedAt: now, purchasedAt: now, coins: 75, walletRevision: 2,
  })])
})

it('rejects conflicting catalog identity for a previously delivered payment', async () => {
  seedProgress()
  await fulfill(config, coinPayment)
  const otherPack: Product = { ...coinProduct, id: 'coins-large', coins: 500 }
  await expect(fulfill(config, { ...coinPayment, product: otherPack })).rejects.toThrow('Payment receipt conflict.')
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, shop: { coins: 75 } })
  expect(receipts('billing-receipt')).toHaveLength(1)
})

it('retries a stale inventory ETag using the newer wallet balance', async () => {
  seedProgress()
  storage.beforeBatch = () => {
    storage.beforeBatch = undefined
    const progress = rows.get(rowKey(userId, 'progress'))
    if (!progress) throw new Error('Expected progress.')
    write({ ...progress, revision: 2, shop: { coins: 15, owned: [], equipped: {} } })
  }
  await fulfill(config, coinPayment)
  expect(await readProgress(config, userId)).toMatchObject({ revision: 3, shop: { coins: 90 } })
  expect(receipts('billing-receipt')).toEqual([expect.objectContaining({ coins: 75, walletRevision: 3 })])
})

it('fails closed for stale purchases, missing inventories and accounts being deleted', async () => {
  await expect(fulfill(config, coinPayment)).rejects.toMatchObject({ status: 409 })
  seedProgress(userId, now + 1_000)
  await expect(fulfill(config, coinPayment)).rejects.toThrow('predates this player inventory')
  seedProgress()
  storage.beforeBatch = () => {
    storage.beforeBatch = undefined
    const current = rows.get(rowKey(userId, 'progress'))
    if (!current) throw new Error('Expected progress.')
    write({ ...current, accountDeletionRequestedAt: now })
  }
  await expect(fulfill(config, coinPayment)).rejects.toMatchObject({ status: 409 })
  expect(receipts('billing-receipt')).toHaveLength(0)
  expect(await readProgress(config, userId)).toMatchObject({ accountDeletionRequestedAt: now, shop: { coins: 0 } })
})

it('rejects an active guest and a finalized purchase without its own matching receipt', async () => {
  seedProgress(guestId)
  write({ id: 'guest-identity', userId: guestId, kind: 'guest', state: 'active', lastActiveAt: now })
  await expect(fulfill(config, { ...coinPayment, userId: guestId })).rejects.toMatchObject({ status: 403 })
  seedProgress()
  await expect(fulfill(config, { ...premiumPayment, finalized: true })).rejects.toThrow('no matching receipt')
  expect(await readProgress(config, guestId)).toMatchObject({ revision: 1, shop: { coins: 0 } })
  expect(receipts('billing-receipt')).toHaveLength(0)
})

it('requires a published premium season at the payment time and permits delayed delivery', async () => {
  seedProgress()
  vi.setSystemTime(season.endsAt + 1)
  await expect(fulfill(config, { ...premiumPayment, purchasedAt: season.endsAt })).rejects.toThrow('needs review')
  expect(receipts('billing-receipt')).toHaveLength(0)
  await fulfill(config, premiumPayment)
  const progress = await readProgress(config, userId)
  expect(progress?.seasonPasses).toEqual([{ season, progress: { seasonId: SEASON_ID, days: [], spins: [] } }])
  expect(receipts('billing-receipt')).toEqual([expect.objectContaining({
    provider: 'play', productId: premiumProduct.id, seasonId: SEASON_ID, purchasedAt: now, grantedAt: season.endsAt + 1,
  })])
  expect(seasonSourceIds()).toEqual([`forge-slot:${SEASON_ID}:0:founder`])
})

it('unlocks earned premium slots atomically while preserving free progress and gates future Cup rewards', async () => {
  seedProgress()
  await creditCup(FIRST_WEEK)
  await creditCup(SECOND_WEEK)
  const freeSpin = { seasonId: SEASON_ID, day: 1, lane: 'free' }
  const premiumSpin = { seasonId: SEASON_ID, day: 2, lane: 'founder' }
  await expect(claimForgeSpin(config, userId, { ...premiumSpin, advanced: true }, now, 'blue')).rejects.toMatchObject({ status: 400 })
  await expect(claimForgeSpin(config, userId, premiumSpin, now, 'blue')).rejects.toMatchObject({ status: 400 })
  await claimForgeSpin(config, userId, freeSpin, now, 'blue')
  const before = await readProgress(config, userId)
  const freeCard = winterCardOutfit('blue', 'Common')
  const premiumCard = winterCardOutfit('red', 'Legendary')
  expect(before?.ownedOutfits).toContain(freeCard)
  expect(before?.ownedOutfits).not.toContain(premiumCard)
  expect(seasonSourceIds()).toEqual([`forge-slot:${SEASON_ID}:0:founder`, `forge-slot:${SEASON_ID}:1:free`, `forge-slot:${SEASON_ID}:2:free`])

  storage.loseResponse = true
  await expect(fulfill(config, premiumPayment)).rejects.toThrow('Response lost after commit.')
  storage.loseResponse = false
  await fulfill(config, { ...premiumPayment, finalized: true })
  const upgraded = await readProgress(config, userId)
  expect(upgraded).toMatchObject({ revision: (before?.revision ?? 0) + 1, shop: { coins: 0 }, ledger: { balance: 1 } })
  expect(upgraded?.ownedOutfits).toEqual(expect.arrayContaining([freeCard, premiumCard]))
  expect(upgraded && playerSeasonPass(upgraded, SEASON_ID)?.progress).toEqual(before && playerSeasonPass(before, SEASON_ID)?.progress)
  expect(seasonSourceIds()).toEqual([
    `forge-slot:${SEASON_ID}:0:founder`, `forge-slot:${SEASON_ID}:1:founder`, `forge-slot:${SEASON_ID}:1:free`,
    `forge-slot:${SEASON_ID}:2:founder`, `forge-slot:${SEASON_ID}:2:free`,
  ])
  expect(receipts('billing-receipt')).toHaveLength(1)

  const nextPremiumSpin = { ...premiumSpin, day: 3 }
  await expect(claimForgeSpin(config, userId, nextPremiumSpin, now, 'blue')).rejects.toMatchObject({ status: 409 })
  const claim = await claimForgeSpin(config, userId, premiumSpin, now, 'blue')
  const replay = await claimForgeSpin(config, userId, premiumSpin, now, 'blue')
  expect(replay.transaction).toEqual(claim.transaction)
  expect(replay.progress.ledger.balance).toBe(2)
  await creditCup(THIRD_WEEK)
  await creditCup(THIRD_WEEK)
  expect(seasonSourceIds()).toEqual(expect.arrayContaining([`forge-slot:${SEASON_ID}:3:free`, `forge-slot:${SEASON_ID}:3:founder`]))
  expect(seasonSourceIds()).toHaveLength(7)
  const after = await claimForgeSpin(config, userId, nextPremiumSpin, now, 'blue')
  expect(after.progress.ledger.balance).toBe(3)
  expect(playerSeasonPass(after.progress, SEASON_ID)?.progress.cups).toEqual([FIRST_WEEK, SECOND_WEEK, THIRD_WEEK])
})


it('credits only one of two distinct concurrent payments for the same Premium pass', async () => {
  seedProgress()
  const stripePremium = { ...premiumPayment, provider: 'stripe', reference: 'cs_independent_charge' } as const
  const results = await Promise.allSettled([fulfill(config, premiumPayment), fulfill(config, stripePremium)])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results).toContainEqual(expect.objectContaining({
    status: 'rejected', reason: expect.objectContaining({ reason: 'premium-duplicate' }),
  }))
  expect(receipts('billing-receipt')).toHaveLength(1)
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2 })
})

it('commits credit time and accounting with the wallet receipt and rolls back if the order is reversed first', async () => {
  seedProgress()
  const id = 'order:fixture'
  write({ id, userId, status: 'pending' })
  const order = rows.get(rowKey(userId, id))
  const guard = {
    beforeCredit: async () => {},
    operation: (creditedAt: number): OperationInput => {
      if (!order?._etag) throw new Error('Missing queued purchase.')
      return { operationType: 'Patch', id, ifMatch: order._etag, resourceBody: {
        operations: [{ op: 'set', path: '/creditedAt', value: creditedAt }],
      } }
    },
  }
  const amount = { currency: 'jpy', amountMinor: 300 }
  await fulfill(config, { ...coinPayment, amount }, guard)
  expect(rows.get(rowKey(userId, id))).toMatchObject({ creditedAt: now })
  expect(receipts('billing-receipt')).toEqual([expect.objectContaining(amount)])

  write({ id, userId, status: 'review', failure: 'refunded' })
  await expect(fulfill(config, { ...coinPayment, reference: 'cs_reversed' }, guard)).rejects.toThrow('needs retry')
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, shop: { coins: 75 } })
  expect(receipts('billing-receipt')).toHaveLength(1)
  expect(rows.get(rowKey(userId, id))).toMatchObject({ status: 'review', failure: 'refunded' })
})

it('credits the configured owner exactly once for a sandbox-only Stripe pack in production', async () => {
  seedProgress()
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'owner-client')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', userId)
  const payment = { ...coinPayment, product: { ...coinProduct, id: OWNER_TEST_PRODUCT_ID, coins: 100 } }
  await fulfill(config, payment)
  await fulfill(config, payment)
  expect(await readProgress(config, userId)).toMatchObject({ shop: { coins: 100 } })
  expect(receipts('billing-receipt')).toEqual([expect.objectContaining({ productId: OWNER_TEST_PRODUCT_ID, coins: 100 })])
})

it('refuses an owner-trial grant for a regular account, Play, or an ordinary live product', async () => {
  seedProgress()
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'owner-test')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'owner-client')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '222')
  const trial = { ...coinPayment, product: { ...coinProduct, id: OWNER_TEST_PRODUCT_ID } }
  await expect(fulfill(config, trial)).rejects.toMatchObject({ reason: 'invalid-payment' })
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', userId)
  await expect(fulfill(config, { ...trial, provider: 'play' })).rejects.toMatchObject({ reason: 'invalid-payment' })
  await expect(fulfill(config, coinPayment)).rejects.toMatchObject({ reason: 'invalid-payment' })
  vi.stubEnv('TRACKFORGE_BILLING_MODE', 'live')
  await expect(fulfill(config, trial)).rejects.toMatchObject({ reason: 'invalid-payment' })
  expect(receipts('billing-receipt')).toHaveLength(0)
  expect(await readProgress(config, userId)).toMatchObject({ revision: 1 })
})
