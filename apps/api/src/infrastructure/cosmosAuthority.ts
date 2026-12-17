import { randomUUID } from 'node:crypto'
import type { Container, RequestOptions } from '@azure/cosmos'
import type { ApiConfig } from './config.js'
import { cosmosAccountTopology, cosmosContainer } from './cloudCosmos.js'
import { withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'

type AuthorityContainer = 'inbox' | 'records' | 'players'
const FENCE_KIND = 'partition-read-fence-v1'
const BOARD_FENCE_ID = 'cup-standings-read-fence-v1'

function requireToken(headers: { [key: string]: unknown }): string {
  const token = headers['x-ms-session-token']
  if (typeof token !== 'string' || !token.length) throw new Error('Missing authoritative partition session watermark.')
  return token
}

async function ownerWatermark(container: Container, userId: string): Promise<string> {
  // A single atomic transaction leaves no personal marker behind, including
  // on a lost acknowledgement. Never touch the progress or proof ETag.
  const id = `${FENCE_KIND}:${randomUUID()}`
  const result = await withCosmosRetry(() => container.items.batch([
    { operationType: 'Create', resourceBody: { id, userId, kind: FENCE_KIND } },
    { operationType: 'Delete', id },
  ], userId))
  const statuses = result.result?.map(operation => operation.statusCode) ?? []
  if (statuses.length !== 2 || !statuses.every(isHttpSuccess))
    throw new Error('Owner partition watermark transaction failed.')
  return requireToken(result.headers)
}

async function competitionWatermark(container: Container, name: 'inbox' | 'records', partition: string): Promise<string> {
  const id = name === 'records' ? BOARD_FENCE_ID : FENCE_KIND
  const address = name === 'records' ? { leaderboardId: partition } : { userId: partition }
  const { headers } = await withCosmosRetry(() => container.items.upsert({
    id, ...address, kind: id, nonce: randomUUID(),
  }))
  return requireToken(headers)
}

/** A fresh same-partition write watermark on a single-region Session account
 * replaces Strong only at the read boundary. It is not a cross-partition lock;
 * callers still need their existing conditional writes and admission fences.
 * Session support must be validated against the real service before activation. */
export async function authorityReadOptions(config: ApiConfig, name: AuthorityContainer, partition: string): Promise<RequestOptions> {
  const account = await cosmosAccountTopology(config)
  if (account.consistency === 'Strong') return { consistencyLevel: 'Strong' }
  if (account.consistency !== 'Session' || !account.singleRegion)
    throw new HttpError(HTTP_STATUS.conflict, 'Authoritative reads require Strong or single-region Session consistency.')
  const container = cosmosContainer(config, name)
  const sessionToken = name === 'players' ? await ownerWatermark(container, partition) :
    await competitionWatermark(container, name, partition)
  return { consistencyLevel: 'Session', sessionToken }
}
