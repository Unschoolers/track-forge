import type { Container } from '@azure/cosmos'
import { HttpError } from '../http/http.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { deletionJobId } from '../account/accountDeletionContract.js'

/** Discover only owners with private track rows. Keyset paging avoids exposing
 * player identities in logs or requiring manually maintained account lists. */
export async function discoverNextMigrationAccount(tracks: Container, after = ''): Promise<string | undefined> {
  const iterator = tracks.items.query<string>({
    query: 'SELECT TOP 1 VALUE c.userId FROM c WHERE c.kind = @kind AND IS_STRING(c.userId) AND c.userId > @after ORDER BY c.userId ASC',
    parameters: [{ name: '@kind', value: 'personal-sync' }, { name: '@after', value: after }],
  }, { maxItemCount: 1 })
  while (iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    // Cosmos SDK legacy fetchNext can expose undefined for empty pages
    // (azure-sdk-for-js#39871). Exhaustion is determined by the iterator,
    // not by an empty page: later pages may still contain accounts.
    for (const owner of page.resources ?? []) {
      if (typeof owner !== 'string' || !/^\d{1,128}$/.test(owner) || owner <= after) throw new Error('Invalid migration account in discovery.')
      return owner
    }
  }
  return undefined
}

export async function requireActiveAccount(players: Container, owner: string): Promise<void> {
  if (!/^\d{1,128}$/.test(owner)) throw new Error('Invalid migration account.')
  try {
    const row = (await withCosmosRetry(() => players.item(deletionJobId, owner).read())).resource
    if (row) throw new HttpError(410, 'Account deletion is pending; migration refused.')
  } catch (error) { if (!isNotFoundError(error)) throw error }
}

