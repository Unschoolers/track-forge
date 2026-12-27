import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'

export interface ApiConfig {
  readonly cosmosEndpoint: string
  readonly databaseId: string
  readonly googleClientId: string
}

function validEndpoint(raw?: string): string | undefined {
  if (!raw || !URL.canParse(raw)) return
  const endpoint = new URL(raw)
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/' || endpoint.search || endpoint.hash) return
  return endpoint.href
}

export function getConfig(): ApiConfig {
  const cosmosEndpoint = validEndpoint(process.env.COSMOSDB_ENDPOINT?.trim())
  const databaseId = process.env.TRACKFORGE_COSMOS_DATABASE_ID?.trim()
  const googleClientId = process.env.TRACKFORGE_GOOGLE_CLIENT_ID?.trim()
  const billingSandbox = process.env.TRACKFORGE_BILLING_MODE === 'test' && databaseId === 'trackforge-billing-test'
  if (!cosmosEndpoint || (databaseId !== 'trackforge-prod' && !billingSandbox) || !googleClientId)
    throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud storage is not configured.')
  return { cosmosEndpoint, databaseId, googleClientId }
}
