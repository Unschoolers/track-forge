import { beforeEach, expect, it, vi } from 'vitest'
import { PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { requireReleasedGiftCup } from '../../src/progression/vehicleGiftRelease.js'
import { requireOutfitGiftRelease } from '../../src/progression/outfitGiftRelease.js'
import { readSeasonalGiftFeatures } from '../../src/progression/seasonal.js'
import { decodeSeasonalQuestFeatures } from '../../../../src/domain/progression/seasonalQuest.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import type { OutfitGiftRequest } from '../../src/progression/outfitGiftRecord.js'

vi.mock('../../src/progression/vehicleGiftRelease.js', () => ({ requireReleasedGiftCup: vi.fn() }))
vi.mock('../../src/progression/seasonal.js', () => ({ readSeasonalGiftFeatures: vi.fn() }))
const config = {} as ApiConfig
const key = 'a'.repeat(32)
const manifest = { ...historicalCupManifest(PODIUM_CUP_START), _etag: 'manifest' }
const now = manifest.snapshot.endsAt + 300_000

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(requireReleasedGiftCup).mockResolvedValue(manifest)
})

it('allows all registered rarities for a released car and rejects mismatched or unavailable Cup evidence', async () => {
  const request: OutfitGiftRequest = { key, rewardKind: 'racer-card', rewardId: 'blue:s1-legendary', release: PODIUM_CUP_START }
  await expect(requireOutfitGiftRelease(config, request, now)).resolves.toMatchObject({ reward: { outfitId: request.rewardId, rarity: 'Legendary' }, digest: manifest.revision })
  await expect(requireOutfitGiftRelease(config, { ...request, rewardId: 'blue:s1-rare' }, now)).resolves.toMatchObject({ reward: { rarity: 'Rare' } })
  await expect(requireOutfitGiftRelease(config, { ...request, rewardId: 'green:s1-legendary' }, now)).rejects.toMatchObject({ status: 409 })
  vi.mocked(requireReleasedGiftCup).mockRejectedValue(new Error('No release evidence'))
  await expect(requireOutfitGiftRelease(config, request, now)).rejects.toThrow('No release evidence')
})

it('requires a matching ended server-configured event and preserves its registered rarity', async () => {
  const event = decodeSeasonalQuestFeatures([{ id: 'winter', title: 'Winter', startsAt: 1, endsAt: 100, activity: 'win', target: 2, outfitId: 'red:winter', rarity: 'Rare' }])
  vi.mocked(readSeasonalGiftFeatures).mockReturnValue(event)
  const request: OutfitGiftRequest = { key, rewardKind: 'avatar', rewardId: 'red:winter', release: 'winter' }
  await expect(requireOutfitGiftRelease(config, request, 99)).rejects.toMatchObject({ status: 409 })
  await expect(requireOutfitGiftRelease(config, request, 100)).resolves.toMatchObject({ reward: { outfitId: 'red:winter', label: 'Winter', rarity: 'Rare' } })
  await expect(requireOutfitGiftRelease(config, { ...request, rewardId: 'red:other' }, 100)).rejects.toMatchObject({ status: 409 })
  vi.mocked(readSeasonalGiftFeatures).mockReturnValue(event.map(feature => ({ ...feature, gifting: 'not-giftable' })))
  await expect(requireOutfitGiftRelease(config, request, 100)).rejects.toMatchObject({ status: 409 })
})

it('does not treat a custom racer Cup as release evidence for legacy card gifts', async () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  vi.mocked(requireReleasedGiftCup).mockResolvedValue({ ...manifest, racerReward })
  const request: OutfitGiftRequest = { key, rewardKind: 'racer-card', rewardId: 'blue:s1-legendary', release: PODIUM_CUP_START }
  await expect(requireOutfitGiftRelease(config, request, now)).rejects.toMatchObject({ status: 409 })
})
