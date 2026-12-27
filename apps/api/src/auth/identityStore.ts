import { GUEST_ACTIVITY_WRITE_INTERVAL_MS } from '../../../../src/domain/progression/guestRetention.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { readCurrentPartitionItem } from '../infrastructure/partitionSessionFence.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { readEmailBinding, isEmailSubject } from './emailBinding.js'

export const guestIdentityId = 'guest-identity'
export type AccountKind = 'guest' | 'registered'
export interface PlayerPrincipal { userId: string; kind: AccountKind }
export type GuestIdentityState = 'active' | 'linking' | 'purging' | 'archived'
export interface GuestIdentity {
  id: typeof guestIdentityId
  userId: string
  kind: AccountKind
  state: GuestIdentityState
  lastActiveAt: number
  linkSubject?: string
  linkProvider?: 'email'
}
export type StoredGuestIdentity = GuestIdentity & { _etag: string }

function validLinkState(row: GuestIdentity): boolean {
  return (row.linkProvider === undefined || row.linkProvider === 'email') &&
    (row.linkSubject === undefined ? row.linkProvider === undefined :
      row.linkProvider === 'email' ? isEmailSubject(row.linkSubject) : /^[0-9]{1,128}$/.test(row.linkSubject)) &&
    (row.state !== 'linking' || row.linkSubject !== undefined) &&
    (row.kind !== 'registered' || row.state === 'archived' || row.linkSubject !== undefined) &&
    (row.kind !== 'guest' || row.state !== 'active' || row.linkSubject === undefined)
}

function validGuestIdentity(row: GuestIdentity, userId: string): boolean {
  return row.id === guestIdentityId && row.userId === userId && /^guest_[a-f0-9]{32}$/.test(userId) &&
    (row.kind === 'guest' || row.kind === 'registered') &&
    (row.state === 'active' || row.state === 'linking' || row.state === 'purging' || (row.state === 'archived' && row.kind === 'registered')) &&
    Number.isSafeInteger(row.lastActiveAt) && row.lastActiveAt >= 0 &&
    (row.kind === 'guest' || row.state !== 'linking') && validLinkState(row)
}

/** Missing, malformed, and inaccessible identity records never imply registration. */
export async function readGuestIdentity(config: ApiConfig, userId: string): Promise<StoredGuestIdentity | null> {
  if (!/^guest_[a-f0-9]{32}$/.test(userId)) throw new Error('Invalid guest owner.')
  try {
    const { resource } = await readCurrentPartitionItem<StoredGuestIdentity>(
      cosmosContainer(config, 'players'), 'userId', userId, guestIdentityId)
    if (!resource) return null
    if (!validGuestIdentity(resource, userId) || typeof resource._etag !== 'string' || !resource._etag)
      throw new Error('Invalid guest identity record.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

/** Registered guest sessions are valid only while their provider binding names them.
 * A replacement fences both owners until the new binding is committed. */
async function requireBoundGuest(config: ApiConfig, identity: StoredGuestIdentity): Promise<void> {
  if (!identity.linkSubject) throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
  if (identity.linkProvider === 'email') {
    const binding = await readEmailBinding(config, identity.linkSubject)
    if (binding?.state !== 'bound' || binding.playerId !== identity.userId)
      throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
    return
  }
  try {
    const { resource } = await readCurrentPartitionItem<{ id: string; userId: string; playerId: string; state: string }>(
      cosmosContainer(config, 'players'), 'userId', identity.linkSubject, 'google-identity')
    if (resource?.id !== 'google-identity' || resource.userId !== identity.linkSubject ||
        resource.playerId !== identity.userId || resource.state !== 'bound')
      throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
  } catch (error) {
    if (isNotFoundError(error)) throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
    throw error
  }
}

export async function resolveAccountKind(config: ApiConfig, userId: string): Promise<AccountKind> {
  if (!isPlayerId(userId)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid account identity.')
  if (/^[0-9]{1,128}$/.test(userId)) return 'registered'
  const row = await readGuestIdentity(config, userId)
  if (row?.state !== 'active') throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
  if (row.kind === 'registered') await requireBoundGuest(config, row)
  return row.kind
}

function allowedTransition(previous: GuestIdentity, next: GuestIdentity): boolean {
  if (previous.state === 'purging' || previous.state === 'archived' || next.state === 'purging' || next.state === 'archived') return false
  if (previous.kind === 'registered')
    return next.kind === 'registered' && next.state === 'active' && next.linkSubject === previous.linkSubject && next.linkProvider === previous.linkProvider
  if (previous.state === 'active') return next.kind === 'guest' && (next.state === 'active' || next.state === 'linking')
  return (next.kind === 'guest' && next.state === 'active') ||
    (next.kind === 'registered' && next.state === 'active' && next.linkSubject === previous.linkSubject && next.linkProvider === previous.linkProvider)
}

/** Use the observed ETag to serialize activity, linking and cleanup admission.
 * Purge must additionally create its deletion marker in the same partition batch;
 * this helper alone is not a purge admission transaction. */
export async function replaceGuestIdentity(config: ApiConfig, row: GuestIdentity, etag: string): Promise<boolean> {
  if (!validGuestIdentity(row, row.userId) || !etag) throw new Error('Invalid guest identity update.')
  const previous = await readGuestIdentity(config, row.userId)
  if (!previous || previous._etag !== etag) return false
  if (!allowedTransition(previous, row)) throw new Error('Invalid guest identity transition.')
  try {
    await withCosmosRetry(() => cosmosContainer(config, 'players').item(guestIdentityId, row.userId)
      .replace(row, { accessCondition: { type: 'IfMatch', condition: etag } }))
    return true
  } catch (error) {
    if (isPreconditionFailedError(error) || isNotFoundError(error)) return false
    throw error
  }
}

/** Resolve only a verified Google subject. A present binding must be complete and
 * agree with the durable guest record; incomplete reservations fail closed. */
export async function resolveGooglePlayerId(config: ApiConfig, subject: string): Promise<string> {
  if (!/^[0-9]{1,128}$/.test(subject)) throw new HttpError(HTTP_STATUS.unauthorized, 'Invalid Google identity.')
  const container = cosmosContainer(config, 'players')
  try {
    const { resource } = await withCosmosRetry(() => container
      .item('google-identity', subject).read<{ id: string; userId: string; playerId: string; state: string }>())
    if (!resource) return await legacyGoogleSubject(container, subject)
    if (resource.id !== 'google-identity' || resource.userId !== subject ||
        resource.state !== 'bound' || !/^guest_[a-f0-9]{32}$/.test(resource.playerId)) {
      throw new Error('Invalid or incomplete Google identity binding.')
    }
    const identity = await readGuestIdentity(config, resource.playerId)
    if (identity?.kind !== 'registered' || identity.state !== 'active' || identity.linkProvider !== undefined || identity.linkSubject !== subject) {
      throw new Error('Google identity binding is not registered to this subject.')
    }
    return resource.playerId
  } catch (error) {
    if (isNotFoundError(error)) return await legacyGoogleSubject(container, subject)
    throw error
  }
}

async function legacyGoogleSubject(container: ReturnType<typeof cosmosContainer>, subject: string): Promise<string> {
  const { resource } = await withCosmosRetry(() => container.read())
  if (!resource) throw new Error('Player identity container unavailable.')
  return subject
}

const ACTIVITY_RETRIES = 3

/** Admit a guest-derived session only after observing current account state.
 * A stale guest activity timestamp is conditionally advanced before admission;
 * cleanup must claim the same ETag, so it cannot race past this update. */
export async function authenticateGuestIdentity(config: ApiConfig, userId: string, now = Date.now()): Promise<AccountKind> {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid activity time.')
  for (let attempt = 0; attempt < ACTIVITY_RETRIES; attempt++) {
    const current = await readGuestIdentity(config, userId)
    if (current?.state !== 'active') throw new HttpError(HTTP_STATUS.unauthorized, 'Account identity unavailable.')
    if (current.kind === 'registered') {
      await requireBoundGuest(config, current)
      return 'registered'
    }
    if (now - current.lastActiveAt < GUEST_ACTIVITY_WRITE_INTERVAL_MS) return 'guest'
    const { _etag, ...row } = current
    if (await replaceGuestIdentity(config, { ...row, lastActiveAt: now }, _etag)) return 'guest'
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Guest identity changed. Retry.')
}
