import { DEFAULT_SHOP_CONFIG } from '../../../../src/domain/progression/shopOffers.js'
import { readShopConfig } from '../../src/admin/shopConfig.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { decodeSeasonalQuestFeatures } from '../../../../src/domain/progression/seasonalQuest.js'
import { historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { activeCupWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { requireReleasedGiftCup } from '../../src/progression/vehicleGiftRelease.js'
import { readSeasonalGiftFeatures } from '../../src/progression/seasonal.js'
import { readGiftCatalog } from '../../src/progression/giftCatalogStore.js'
import { HttpError } from '../../src/http/http.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/admin/shopConfig.js', () => ({ readShopConfig: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn() }))
vi.mock('../../src/progression/vehicleGiftRelease.js', () => ({ requireReleasedGiftCup: vi.fn() }))
vi.mock('../../src/progression/seasonal.js', () => ({ readSeasonalGiftFeatures: vi.fn() }))
const config = {} as ApiConfig
const first = PODIUM_CUP_START
const current = first + 7 * 5
const now = 1_800_000_000_000
const eventDurationMs = 7 * 24 * 60 * 60 * 1000

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(activeCupWeek).mockResolvedValue(current)
  vi.mocked(readSeasonalGiftFeatures).mockReturnValue(decodeSeasonalQuestFeatures([
    { id: 'winter', title: 'Winter', startsAt: now - eventDurationMs, endsAt: now, activity: 'win', target: 2, outfitId: 'red:winter', rarity: 'Rare' },
    { id: 'later', title: 'Later', startsAt: now, endsAt: now + eventDurationMs, activity: 'win', target: 2, outfitId: 'red:later', rarity: 'Rare' },
  ]))
  vi.mocked(requireReleasedGiftCup).mockImplementation(async (_config, week) => {
    if (week !== first) throw new HttpError(409, 'Unreleased.')
    return { ...historicalCupManifest(week), _etag: 'manifest' }
  })
})

it('lists registered definitions and only authoritative released Cup and avatar sources in bounded pages', async () => {
  const page = await readGiftCatalog(config, now)
  expect(page.candidates).toContainEqual({ kind: 'reaction', id: 'seriously', availability: 'available' })
  expect(page.released).toEqual([{ kind: 'avatar', id: 'red:winter', release: 'winter', preview: { label: 'Winter', rarity: 'Rare' } }])
  expect(page.nextWeek).toBe(first + 7)
  expect(requireReleasedGiftCup).toHaveBeenCalledTimes(4)
  const older = await readGiftCatalog(config, now, page.nextWeek)
  expect(older.released).toContainEqual({ kind: 'racer-card', id: 'blue:s1-legendary', release: first })
  expect(older.released.some(source => source.id === 'red:later')).toBe(false)
  expect(older.nextWeek).toBeUndefined()
})

it('does not hide unexpected release-read failure or accept future cursors', async () => {
  await expect(readGiftCatalog(config, now, current + 7)).rejects.toMatchObject({ status: 400 })
  vi.mocked(requireReleasedGiftCup).mockRejectedValue(new Error('Storage failure'))
  await expect(readGiftCatalog(config, now)).rejects.toThrow('Storage failure')
})

it('derives avatar previews from ended server definitions and defaults legacy rarity', async () => {
  vi.mocked(readSeasonalGiftFeatures).mockReturnValue(decodeSeasonalQuestFeatures([
    { id: 'legacy', title: 'Legacy event', startsAt: now - eventDurationMs, endsAt: now, activity: 'win', target: 2, outfitId: 'red:legacy' },
    { id: 'future', title: 'Future event', startsAt: now, endsAt: now + eventDurationMs, activity: 'win', target: 2, outfitId: 'red:future', rarity: 'Legendary' },
  ]))
  const page = await readGiftCatalog(config, now)
  expect(page.released).toContainEqual({ kind: 'avatar', id: 'red:legacy', release: 'legacy',
    preview: { label: 'Legacy event', rarity: 'Common' } })
  expect(page.released.some(source => source.id === 'red:future')).toBe(false)
})

it('does not list legacy card release evidence for a custom racer Cup', async () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  vi.mocked(requireReleasedGiftCup).mockResolvedValue({ ...historicalCupManifest(first), _etag: 'manifest', racerReward })
  const page = await readGiftCatalog(config, now, first)
  expect(page.released.some(source => source.kind === 'racer-card')).toBe(false)
})

it('includes only released Shop offer evidence in the v2 catalog', async () => {
  vi.mocked(readShopConfig).mockResolvedValue({ ...DEFAULT_SHOP_CONFIG, revision: 7, listings: [
    { car: 'blue', item: 'chrome', published: true, price: 200 },
    { car: 'red', item: 'chrome', published: false, price: 200 },
    { car: 'green', item: 'smoke', published: true, price: 100, window: { startsAt: now + 1, endsAt: now + 100 } },
    { car: 'yellow', item: 'neon', published: true, price: 100, window: { startsAt: now - 100, endsAt: now } },
  ] })
  const legacy = await readGiftCatalog(config, now)
  expect(legacy.candidates.some(entry => entry.kind.startsWith('shop-'))).toBe(false)
  expect(readShopConfig).not.toHaveBeenCalled()
  const modern = await readGiftCatalog(config, now, undefined, 2)
  expect(modern.candidates).toContainEqual({ kind: 'shop-coins', id: 'coins', availability: 'available' })
  expect(modern.candidates.filter(entry => entry.kind === 'shop-cosmetic')).toHaveLength(DEFAULT_SHOP_CONFIG.listings.length)
  expect(modern.released.filter(source => source.kind === 'shop-cosmetic')).toEqual([
    { kind: 'shop-cosmetic', id: 'blue:chrome', release: 7, shopKey: { car: 'blue', item: 'chrome' } },
  ])
})
