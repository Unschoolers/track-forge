import { HttpError } from './http.js'

export interface ApiConfig {
  readonly cosmosEndpoint: string
  readonly cosmosKey: string
  readonly databaseId: string
  readonly googleClientId: string
}

export function getConfig(): ApiConfig {
  const cosmosEndpoint = process.env.COSMOSDB_ENDPOINT?.trim()
  const cosmosKey = process.env.COSMOSDB_KEY?.trim()
  const databaseId = process.env.TRACKFORGE_COSMOS_DATABASE_ID?.trim()
  const googleClientId = process.env.TRACKFORGE_GOOGLE_CLIENT_ID?.trim()
  if (!cosmosEndpoint || !cosmosKey || !databaseId || !googleClientId || databaseId.toLowerCase() === 'whatfees') {
    throw new HttpError(503, 'Track Forge cloud storage is not configured.')
  }
  return { cosmosEndpoint, cosmosKey, databaseId, googleClientId }
}
