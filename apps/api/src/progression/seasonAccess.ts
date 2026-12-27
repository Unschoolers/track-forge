import { paidSeason, playerSeason, products } from '../billing/catalog.js'
import type { PlayerProgress } from './progress.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { legacyCompatibleSeason } from './seasonBackgroundProjection.js'
import { ownerSeasonAccess } from './rehearsalOwner.js'

/** Keep guest inventories and the isolated rehearsal on their existing contracts. */
export async function seasonAccess(config: ApiConfig, principal: Parameters<typeof ownerSeasonAccess>[1], now: number, supportsBackgrounds = false, progress?: PlayerProgress | null) {
  const owner = await ownerSeasonAccess(config, principal, now)
  if (principal.kind !== 'registered') return owner
  const published = await seasonAt(config, now)
  const access = products.length ? { ...owner, billingAvailable: true as const } : owner
  if (!published || !(supportsBackgrounds || legacyCompatibleSeason(published))) return access
  if (!published.advanced || !paidSeason(published.id)) return { ...access, currentSeason: published }
  const pinned = progress?.seasonPasses?.find(pass => pass.season.id === published.id)
  const currentSeason = pinned?.season ?? playerSeason(published, Boolean(owner.ownerPremium))
  return { ...access, currentSeason, ...(!currentSeason.advanced ? { premiumAvailable: true as const } : {}) }
}
