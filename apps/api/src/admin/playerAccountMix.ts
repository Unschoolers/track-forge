import type { Container } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const PAGE_SIZE = 250
const MAX_PAGES = 20
const MAX_OWNERS = PAGE_SIZE * MAX_PAGES
export type AccountProvider = 'email' | 'google' | 'guest' | 'unknown'
export type ProviderCounts = Record<AccountProvider, number>
type IdentityProjection = { userId?: unknown; kind?: unknown; state?: unknown; linkProvider?: unknown; linked?: unknown; hasSubject?: unknown }

function provider(row: IdentityProjection): AccountProvider {
  if (row.state !== 'active') return 'unknown'
  if (row.kind === 'guest' && row.hasSubject === false && row.linkProvider === undefined) return 'guest'
  if (row.kind !== 'registered' || row.linked !== true) return 'unknown'
  if (row.linkProvider === 'email') return 'email'
  return row.linkProvider === undefined ? 'google' : 'unknown'
}

/** Resolve only active owners. The query never projects the linked subject. */
export async function queryPlayerAccountTypes(players: Container, owners: readonly string[]): Promise<Map<string, AccountProvider>> {
  const types = new Map<string, AccountProvider>()
  const guests = [...new Set(owners.filter(id => isPlayerId(id) && id.startsWith('guest_')))]
  if (guests.length > MAX_OWNERS) throw new Error('Account mix exceeds read budget.')
  if (!guests.length) return types
  const requested = new Set(guests)
  const seen = new Set<string>()
  const iterator = players.items.query<IdentityProjection>({
    query: 'SELECT c.userId, c.kind, c.state, c.linkProvider, IS_STRING(c.linkSubject) AS linked, ' +
      'IS_DEFINED(c.linkSubject) AS hasSubject FROM c WHERE c.id = "guest-identity" AND ARRAY_CONTAINS(@owners, c.userId)',
    parameters: [{ name: '@owners', value: guests }],
  }, { maxItemCount: PAGE_SIZE })
  for (let page = 0; page < MAX_PAGES && iterator.hasMoreResults(); page++) {
    const result = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of result.resources) {
      if (typeof row.userId !== 'string' || !requested.has(row.userId)) continue
      types.set(row.userId, seen.has(row.userId) ? 'unknown' : provider(row))
      seen.add(row.userId)
    }
  }
  if (iterator.hasMoreResults()) throw new Error('Account mix exceeds read budget.')
  return types
}

export async function readPlayerAccountTypes(config: ApiConfig, owners: readonly string[]) {
  if (!owners.some(id => isPlayerId(id) && id.startsWith('guest_'))) return new Map<string, AccountProvider>()
  return queryPlayerAccountTypes(cosmosContainer(config, 'players'), owners)
}

export function countAccountProviders(owners: readonly string[], types: ReadonlyMap<string, AccountProvider>): ProviderCounts {
  const counts: ProviderCounts = { email: 0, google: 0, guest: 0, unknown: 0 }
  for (const id of owners) {
    const type = !isPlayerId(id) ? 'unknown' : id.startsWith('guest_') ? types.get(id) ?? 'unknown' : 'google'
    counts[type]++
  }
  return counts
}
