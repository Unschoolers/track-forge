import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'

/** Real deployment metadata, not a synthetic rehearsal or operator assertion.
 * The selected schedule and participant batches remain the write authority. */
export async function checkDedicatedCupStorage(config: ApiConfig): Promise<boolean> {
  const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'cups').read())
  return resource?.id === 'cups' && resource.partitionKey?.paths?.length === 1 &&
    resource.partitionKey.paths[0] === '/cupId'
}
