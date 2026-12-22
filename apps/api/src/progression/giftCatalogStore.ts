import { shopGiftCatalogId, type GiftableReward, type GiftCatalogPage, type GiftProtocolVersion, type GiftReleaseSource } from '../../../../src/domain/progression/gifting.js'
import { cupExtraReward } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { seasonalAvatarReward } from '../../../../src/domain/progression/seasonalQuest.js'
import { giftCandidates } from '../../../../src/domain/progression/giftCatalog.js'
import { isWeeklyCupId, PODIUM_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { resolveOffer } from '../../../../src/domain/progression/shopOffers.js'
import { readShopConfig } from '../admin/shopConfig.js'
import { activeCupWeek } from '../cups/cupEffectiveSchedule.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { requireReleasedGiftCup } from './vehicleGiftRelease.js'
import { readSeasonalGiftFeatures } from './seasonal.js'
import { cardIdentity, isGiftableAvatarId } from './outfitGiftRecord.js'

const WEEKS_PER_PAGE = 4
const DAYS_PER_WEEK = 7

/** Read-only release evidence, never a grant or a bundled-art release assumption. */
async function releasedCupRewards(config: ApiConfig, week: number, now: number, candidates: readonly GiftableReward[]): Promise<GiftReleaseSource[]> {
  try {
    const manifest = await requireReleasedGiftCup(config, week, now)
    const { snapshot } = manifest
    const reward = cupExtraReward(manifest)
    const sources: GiftReleaseSource[] = []
    for (const candidate of candidates) {
      if (candidate.kind === 'vehicle-skin' && candidate.id === reward?.skinId)
        sources.push({ kind: candidate.kind, id: candidate.id, release: week })
      if (!manifest.racerReward && candidate.kind === 'racer-card' && week >= PODIUM_CUP_START && cardIdentity(candidate.id)?.car === snapshot.car)
        sources.push({ kind: candidate.kind, id: candidate.id, release: week })
    }
    return sources
  } catch (error) {
    if (error instanceof HttpError && error.status === HTTP_STATUS.conflict) return []
    throw error
  }
}

function releasePage(start: number): number[] {
  return Array.from({ length: WEEKS_PER_PAGE }, (_, index) => start - index * DAYS_PER_WEEK).filter(isWeeklyCupId)
}

function seasonalSources(features: ReturnType<typeof readSeasonalGiftFeatures>, now: number): GiftReleaseSource[] {
  return features.filter(feature => feature.gifting !== 'not-giftable' && feature.definition.endsAt <= now &&
    isGiftableAvatarId(feature.definition.outfitId)).map<GiftReleaseSource>(feature => {
    const { label, rarity } = seasonalAvatarReward(feature.definition)
    return { kind: 'avatar', id: feature.definition.outfitId, release: feature.id, preview: { label, rarity } }
  })
}

async function releasedShopRewards(config: ApiConfig, now: number): Promise<GiftReleaseSource[]> {
  const terms = await readShopConfig(config)
  return terms.listings.flatMap(({ car, item }): GiftReleaseSource[] => {
    const shopKey = { car, item }
    const offer = resolveOffer(terms, shopKey, now)
    return offer ? [{ kind: 'shop-cosmetic', id: shopGiftCatalogId(shopKey), release: offer.revision, shopKey }] : []
  })
}

export async function readGiftCatalog(config: ApiConfig, now: number, beforeWeek?: number, version: GiftProtocolVersion = 1): Promise<GiftCatalogPage> {
  const current = await activeCupWeek(config, now)
  const start = beforeWeek ?? current
  if (!isWeeklyCupId(start) || start > current)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift catalog week.')
  const features = readSeasonalGiftFeatures()
  const candidates = giftCandidates(features, version)
  const weeks = releasePage(start)
  const [cups, shop] = await Promise.all([
    Promise.all(weeks.map(week => releasedCupRewards(config, week, now, candidates))),
    version === 2 ? releasedShopRewards(config, now) : [],
  ])
  const nextWeek = start - WEEKS_PER_PAGE * DAYS_PER_WEEK
  return { candidates, released: [...seasonalSources(features, now), ...cups.flat(), ...shop],
    ...(isWeeklyCupId(nextWeek) ? { nextWeek } : {}) }
}
