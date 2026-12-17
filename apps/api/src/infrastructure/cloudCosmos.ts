import { CosmosClient } from '@azure/cosmos'
import { ManagedIdentityCredential } from '@azure/identity'
import type { ApiConfig } from './config.js'

let client: CosmosClient | undefined
function cosmosClient(config: ApiConfig): CosmosClient {
  client ??= new CosmosClient({ endpoint: config.cosmosEndpoint, aadCredentials: new ManagedIdentityCredential() })
  return client
}

export function cosmosContainer(config: ApiConfig, name: 'players' | 'tracks' | 'records' | 'ghosts' | 'sessions' | 'inbox') {
  return cosmosClient(config).database(config.databaseId).container(name)
}

/** Read account metadata, not an SDK point-read override that might be ignored. */
export async function cosmosAccountTopology(config: ApiConfig): Promise<{ consistency: string; singleRegion: boolean }> {
  const { resource } = await cosmosClient(config).getDatabaseAccount()
  if (!resource) throw new Error('Missing Cosmos account metadata.')
  const singleRegion = !resource.enableMultipleWritableLocations &&
    resource.writableLocations.length === 1 && resource.readableLocations.length === 1 &&
    resource.writableLocations[0]?.name === resource.readableLocations[0]?.name
  return { consistency: resource.consistencyPolicy, singleRegion }
}
