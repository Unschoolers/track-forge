import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import type { StoredProgress } from '../progression/repository.js'
import { billingInventoryGuard, readBillingDocument, singleOwner } from './orders.js'
import { playAccountId } from './play.js'

interface PlayAccount { readonly id: string; readonly userId: string; readonly kind: 'billing-play-account'; readonly ttl: -1 }

function mappingKey(accountId: string): string {
  return `billing-play-account:${accountId}`
}

/** Keep an irreversible reverse lookup for recovering Play deliveries without a phone callback. */
export async function bindPlayAccount(config: ApiConfig, progress: StoredProgress): Promise<string> {
  const { userId } = progress
  const accountId = playAccountId(userId)
  const id = mappingKey(accountId)
  const document: PlayAccount = { id, userId, kind: 'billing-play-account', ttl: -1 }
  const read = () => readBillingDocument<PlayAccount>(config, userId, id)
  if (await read()) return accountId
  if (await writePlayerOwnerBatch(config, userId, [{ operationType: 'Create', resourceBody: { ...document } },
    billingInventoryGuard(progress)])) return accountId
  if (await read()) return accountId
  throw new Error('Play account binding unavailable.')
}

export async function playAccountOwner(config: ApiConfig, accountId: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{64}$/.test(accountId)) return
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<Pick<PlayAccount, 'userId'>>({
    query: 'SELECT TOP 2 c.userId FROM c WHERE c.kind = "billing-play-account" AND c.id = @id',
    parameters: [{ name: '@id', value: mappingKey(accountId) }],
  }, { maxItemCount: 2 }).fetchAll())
  const owner = singleOwner(result.resources)?.userId
  if (owner && playAccountId(owner) === accountId) return owner
}
