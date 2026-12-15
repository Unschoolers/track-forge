import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'

export interface ApiConfig {
  readonly cosmosEndpoint: string
  readonly databaseId: string
  readonly googleClientId: string
}

export function getConfig(): ApiConfig {
  const cosmosEndpoint = process.env.COSMOSDB_ENDPOINT?.trim()
  const databaseId = process.env.TRACKFORGE_COSMOS_DATABASE_ID?.trim()
  const googleClientId = process.env.TRACKFORGE_GOOGLE_CLIENT_ID?.trim()
  let endpoint: URL | undefined
  try { if (cosmosEndpoint) endpoint = new URL(cosmosEndpoint) } catch { /* Invalid configuration is rejected below. */ }
  if (endpoint?.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/' || endpoint.search || endpoint.hash ||
      databaseId !== 'trackforge-prod' || !googleClientId) {
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Track Forge cloud storage is not configured.')
  }
  return { cosmosEndpoint: endpoint.href, databaseId, googleClientId }
}
