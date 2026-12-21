import { isReservedPlayerName } from '../../../../src/domain/gameBrand.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ItemDefinition } from '@azure/cosmos'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { digest } from '../tracks/trackBackup.js'
import { normalizeDisplayName } from '../../../../src/domain/track/trackCreator.js'

// Names are globally unique, not unique only within a user's Cosmos partition.
// This small, low-write registry uses one reserved logical partition so a rename
// can atomically reserve the new name and release the old one.
const partition = 'player-name-registry-v1'
const ownerId = (owner: string) => `owner:${digest(owner)}`
const nameId = (name: string) => `name:${digest(name.normalize('NFKC').toLowerCase())}`
type Owner = { id: string; userId: string; kind: 'player-name-owner'; owner: string; name: string; _etag?: string }
type Reservation = { id: string; userId: string; kind: 'player-name-reservation'; owner: string }
const invalidName = 'Choose a valid, non-reserved player name.'
function validName(raw: unknown): string {
  const name = typeof raw === 'string' ? normalizeDisplayName(raw.normalize('NFKC')) : undefined
  if (!name || name.toLowerCase() === 'track forge') throw new HttpError(HTTP_STATUS.badRequest, invalidName)
  return name
}
async function read<T extends ItemDefinition>(config: ApiConfig, id: string): Promise<T | null> {
  try {
    return (await withCosmosRetry(() => cosmosContainer(config, 'players').item(id, partition).read<T>())).resource ?? null
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}
async function readOwner(config: ApiConfig, owner: string): Promise<Owner | null> {
  const row = await read<Owner>(config, ownerId(owner))
  if (row && (row.kind !== 'player-name-owner' || row.userId !== partition || row.owner !== owner || row.id !== ownerId(owner) || !row._etag || !normalizeDisplayName(row.name)))
    throw new Error('Invalid player name owner.')
  return row
}
export async function registeredPlayerName(config: ApiConfig, owner: string): Promise<string | null> {
  return (await readOwner(config, owner))?.name ?? null
}

/** Exact registered-name lookup for an authenticated private challenge.
 * Never expose the returned account ID to the calling client. */
export async function resolveChallengeRecipient(config: ApiConfig, raw: unknown): Promise<string | null> {
  const name = validName(raw)
  const key = nameId(name)
  const reservation = await read<Reservation>(config, key)
  validateReservation(reservation, key)
  if (!reservation) return null
  const owner = await readOwner(config, reservation.owner)
  // A concurrent rename may invalidate the first point read.
  return owner && nameId(owner.name) === key ? owner.owner : null
}

async function reserveAttempt(config: ApiConfig, owner: string, name: string, key: string,
  current: Owner | null): Promise<boolean> {
  const sameKey = current !== null && nameId(current.name) === key
  // An existing owner keeps the name, including case-only edits. Only new claims are reserved.
  if (!sameKey && isReservedPlayerName(name)) throw new HttpError(HTTP_STATUS.badRequest, invalidName)
  const existing = await read<Reservation>(config, key)
  validateReservation(existing, key)
  if (existing && existing.owner !== owner) throw new HttpError(HTTP_STATUS.conflict, 'This player name is already taken.')
  if ((sameKey && !existing) || (!sameKey && existing)) return false
  return commitReservation(config, owner, { name, key }, current, sameKey)
}

function validateReservation(existing: Reservation | null, key: string): void {
  if (existing && (existing.kind !== 'player-name-reservation' || existing.userId !== partition || existing.id !== key))
    throw new Error('Invalid player name reservation.')
}

async function commitReservation(config: ApiConfig, owner: string, { name, key }: { name: string; key: string },
  current: Owner | null, sameKey: boolean): Promise<boolean> {
  const container = cosmosContainer(config, 'players')
  const document: Owner = { id: ownerId(owner), userId: partition, kind: 'player-name-owner', owner, name }
  const reservation: Reservation = { id: key, userId: partition, kind: 'player-name-reservation', owner }
  try {
    const result = await container.items.batch([
      ...(!sameKey ? [{ operationType: 'Create' as const, resourceBody: reservation }] : []),
      current
        ? replaceOwnerOperation(current, document)
        : { operationType: 'Create' as const, resourceBody: document },
      ...(current && !sameKey ? [{ operationType: 'Delete' as const, id: nameId(current.name) }] : []),
    ], partition)
    return reservationCommitted(result.result?.map(operation => operation.statusCode) ?? [], sameKey, Boolean(current))
  } catch (error) {
    if (isRetryableReservationError(error)) return false
    throw error
  }
}

function replaceOwnerOperation(current: Owner, document: Owner) {
  if (!current._etag) throw new Error('Invalid player name owner.')
  return { operationType: 'Replace' as const, id: document.id, ifMatch: current._etag, resourceBody: document }
}

function reservationCommitted(statuses: number[], sameKey: boolean, hasCurrent: boolean): boolean {
  const expected = 1 + Number(!sameKey) + Number(hasCurrent && !sameKey)
  if (statuses.length === expected && statuses.every(code => code >= 200 && code < 300)) return true
  if (statuses.includes(409) || statuses.includes(412) || statuses.includes(404)) return false
  throw new Error(`Name transaction failed: ${statuses.join(',')}`)
}

function isRetryableReservationError(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined
  return isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error) ||
    isConflictError(cause) || isPreconditionFailedError(cause) || isNotFoundError(cause)
}

/** Compare-and-set both documents; a read-only availability check is never sufficient. */
export async function reservePlayerName(config: ApiConfig, owner: string, raw: unknown, rename = true): Promise<string> {
  const name = validName(raw)
  const key = nameId(name)
  for (let attempt = 0; attempt < 4; attempt++) {
    const current = await readOwner(config, owner)
    if (current && (!rename || current.name === name)) return current.name
    // A same-account rename may have committed between the two point reads.
    if (await reserveAttempt(config, owner, name, key, current)) return name
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Player name changed. Retry with your chosen name.')
}

/** Automatic registration claims once and never renames an existing account. */
export async function ensureRegisteredPlayerName(config: ApiConfig, owner: string, proposed: unknown): Promise<string> {
  const existing = await registeredPlayerName(config, owner)
  return existing ?? reservePlayerName(config, owner, proposed, false)
}

/** Legacy Cup submissions share the same claim-only contract. */
export const cupPlayerName = ensureRegisteredPlayerName
