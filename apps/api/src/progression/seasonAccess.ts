import type { ApiConfig } from '../infrastructure/config.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { ownerSeasonAccess } from './rehearsalOwner.js'

/** Keep guest inventories and the isolated rehearsal on their existing contracts. */
export async function seasonAccess(config: ApiConfig, principal: Parameters<typeof ownerSeasonAccess>[1], now: number) {
  const owner = await ownerSeasonAccess(config, principal, now)
  if (principal.kind !== 'registered') return owner
  const currentSeason = await seasonAt(config, now)
  return currentSeason ? { ...owner, currentSeason } : owner
}
