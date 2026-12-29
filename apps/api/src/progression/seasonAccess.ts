import { paidSeason, playerSeason, products } from '../billing/catalog.js'
import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import type { PlayerProgress } from './progress.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { legacyCompatibleSeason } from './seasonBackgroundProjection.js'
import { ownerSeasonAccess } from './rehearsalOwner.js'
import { billingMode } from '../billing/environment.js'
import { stripeSettings } from '../billing/deliveryConfig.js'

/** Keep guest inventories and the isolated rehearsal on their existing contracts. */
export async function seasonAccess(config: ApiConfig, principal: Parameters<typeof ownerSeasonAccess>[1], now: number, supportsBackgrounds = false, progress?: PlayerProgress | null) {
  const owner = await ownerSeasonAccess(config, principal, now)
  if (principal.kind !== 'registered') return owner
  const published = await seasonAt(config, now)
  const mode = billingMode(config)
  const available = products.length > 0 && mode && (mode !== 'owner-test' || (owner.ownerPremium && stripeSettings(config)))
  const access = available ? { ...owner, billingAvailable: true as const } : owner
  if (!published || !(supportsBackgrounds || legacyCompatibleSeason(published))) return access
  return { ...access, ...seasonView(published, Boolean(owner.ownerPremium), progress) }
}

function seasonView(published: SeasonDefinition, owner: boolean, progress?: PlayerProgress | null) {
  if (!published.advanced || !paidSeason(published.id)) return { currentSeason: published }
  const pinned = progress?.seasonPasses?.find(pass => pass.season.id === published.id)
  const currentSeason = pinned?.season ?? playerSeason(published, owner)
  return { currentSeason, ...(!currentSeason.advanced ? { premiumAvailable: true as const } : {}) }
}
