import { beforeEach, expect, it, vi } from 'vitest'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { FORGE_PASS } from '../../../../src/domain/progression/forgePass.js'
import { createRewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import type { PlayerProgress } from '../../src/progression/progress.js'
import { readSeasonCardDates } from '../../src/progression/seasonCardHistory.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

const config = {} as ApiConfig
const userId = '111'
const outfitId = winterCardOutfit('blue', 'Common')
const grantedAt = Date.UTC(2026, 11, 22, 13, 0)
const query = vi.fn()
const fetchAll = vi.fn()

function progress(ownedOutfits: string[] = [outfitId]): PlayerProgress {
  return { userId, ownedOutfits } as PlayerProgress
}

function grant(at: number, scope: { testRunId?: string } = {}, seasonId = FORGE_PASS.id, day = 3, lane: 'free' | 'founder' = 'free') {
  return createRewardGrant({
    userId, sourceType: 'season-pass', sourceId: `forge-slot:${seasonId}:${day}:${lane}`,
    seasonId, grantedAt: at, isTest: scope.testRunId !== undefined,
    ...(scope.testRunId ? { testRunId: scope.testRunId } : {}),
    items: [{ kind: 'card', rewardId: outfitId, quantity: 1 }],
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  query.mockReturnValue({ fetchAll })
  fetchAll.mockResolvedValue({ resources: [] })
})

it('returns the earliest recorded season-pass grant for an owned card from the player partition', async () => {
  fetchAll.mockResolvedValue({ resources: [grant(grantedAt)] })
  await expect(readSeasonCardDates(config, progress())).resolves.toEqual([{ outfitId, at: grantedAt }])
  const [spec, options] = query.mock.calls[0] ?? []
  expect(options).toEqual({ partitionKey: userId, maxItemCount: 1 })
  expect(spec.query).toContain('SELECT TOP 1')
  expect(spec.query).toContain('ORDER BY c.grantedAt ASC')
  expect(spec.query).toContain('c.userId = @user')
  expect(spec.query).toContain('ARRAY_CONTAINS(c.items, @item, true)')
  expect(spec.parameters).toContainEqual({ name: '@isTest', value: false })
  expect(spec.parameters).toContainEqual({ name: '@item', value: { kind: 'card', quantity: 1, rewardId: outfitId } })
  expect(spec.query).not.toContain('c.testRunId')
})

it('selects the first grant across authored seasons for the same owned outfit', async () => {
  const earlier = Date.UTC(2026, 8, 1)
  fetchAll.mockResolvedValue({ resources: [grant(earlier, {}, '11111111-1111-4111-8111-111111111111')] })
  await expect(readSeasonCardDates(config, progress())).resolves.toEqual([{ outfitId, at: earlier }])
  const [spec] = query.mock.calls[0] ?? []
  expect(spec.query).toContain('ORDER BY c.grantedAt ASC')
  expect(spec.query).not.toContain('c.seasonId = @season')
})

it('accepts a card in the season welcome slot', async () => {
  fetchAll.mockResolvedValue({ resources: [grant(grantedAt, {}, FORGE_PASS.id, 0, 'founder')] })
  await expect(readSeasonCardDates(config, progress())).resolves.toEqual([{ outfitId, at: grantedAt }])
})

it('omits owned legacy cards and unowned card receipts without inferring a date', async () => {
  const legacy = 'yellow:legacy-participation'
  const unowned = winterCardOutfit('red', 'Common')
  const owned = progress([outfitId, legacy])
  fetchAll.mockResolvedValueOnce({ resources: [] })
  await expect(readSeasonCardDates(config, owned)).resolves.toBeUndefined()
  expect(query).toHaveBeenCalledTimes(1)
  expect(query.mock.calls[0]?.[0].parameters).toContainEqual({
    name: '@item', value: { kind: 'card', quantity: 1, rewardId: outfitId },
  })
  expect(query.mock.calls[0]?.[0].parameters).not.toContainEqual({
    name: '@item', value: { kind: 'card', quantity: 1, rewardId: unowned },
  })
  query.mockClear()
  await expect(readSeasonCardDates(config, progress([legacy]))).resolves.toBeUndefined()
  expect(query).not.toHaveBeenCalled()
})

it('requires the exact rehearsal run scope and validates each returned grant', async () => {
  const runId = '123e4567-e89b-42d3-a456-426614174000'
  fetchAll.mockResolvedValue({ resources: [grant(grantedAt, { testRunId: runId })] })
  await expect(readSeasonCardDates(config, progress(), { testRunId: runId }))
    .resolves.toEqual([{ outfitId, at: grantedAt }])
  const [spec] = query.mock.calls[0] ?? []
  expect(spec.parameters).toContainEqual({ name: '@isTest', value: true })
  expect(spec.parameters).toContainEqual({ name: '@run', value: runId })
  expect(spec.query).toContain('c.testRunId = @run')
  await expect(readSeasonCardDates(config, progress(), { testRunId: 'another-run' }))
    .rejects.toThrow('Invalid season card provenance receipt.')
})

it('rejects invalid grant dates rather than returning them as acquisition dates', async () => {
  fetchAll.mockResolvedValue({ resources: [{ ...grant(grantedAt), grantedAt: Number.MAX_SAFE_INTEGER }] })
  await expect(readSeasonCardDates(config, progress())).rejects.toThrow('Invalid season card provenance receipt.')
})
