import { CosmosClient } from '@azure/cosmos'
import { ManagedIdentityCredential } from '@azure/identity'
import type { ApiConfig } from './config.js'
import { cosmosMetricsPlugins } from './cosmosMetrics.js'

function createClient(config: ApiConfig) {
  const options = { endpoint: config.cosmosEndpoint, aadCredentials: new ManagedIdentityCredential(), plugins: cosmosMetricsPlugins }
  return new CosmosClient(options)
}

let client: CosmosClient | undefined
export function cosmosContainer(config: ApiConfig, name: 'players' | 'tracks' | 'records' | 'ghosts' | 'sessions' | 'inbox' | 'cups' | 'analytics') {
  client ??= createClient(config)
  return client.database(config.databaseId).container(name)
}
