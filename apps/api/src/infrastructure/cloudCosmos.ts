import { CosmosClient } from '@azure/cosmos'
import { ManagedIdentityCredential } from '@azure/identity'
import type { ApiConfig } from './config.js'

let client: CosmosClient | undefined
export function cosmosContainer(config: ApiConfig, name: 'players' | 'tracks' | 'records' | 'ghosts' | 'sessions' | 'inbox' | 'cups' | 'analytics') {
  client ??= new CosmosClient({ endpoint: config.cosmosEndpoint, aadCredentials: new ManagedIdentityCredential() })
  return client.database(config.databaseId).container(name)
}
