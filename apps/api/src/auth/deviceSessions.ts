import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import type { AccountKind } from './identityStore.js'

const ACCESS_MS = 60 * 60_000
const SESSION_MS = 60 * 24 * 60 * 60_000
const SECRET = /^[A-Za-z0-9_-]{43}$/
const ID = /^[a-f0-9]{32}$/
const hash = (secret: string) => createHash('sha256').update(secret).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const equal = (left: string, right: string) => /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right) &&
  timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))

export interface DeviceSession {
  id: string
  kind: 'device-session'
  userId: string
  accountKind?: AccountKind
  accessHash: string
  refreshHash: string
  previousRefreshHash?: string
  previousAccessHash?: string
  previousAccessExpiresAt?: number
  accessExpiresAt: number
  expiresAt: number
  ttl: number
}
export interface SessionStore {
  create(row: DeviceSession): Promise<void>
  read(id: string): Promise<(DeviceSession & { _etag: string }) | null>
  replace(row: DeviceSession, etag: string): Promise<void>
  remove(id: string, etag: string): Promise<void>
}
export function sessionStore(config: ApiConfig): SessionStore {
  const container = cosmosContainer(config, 'sessions')
  return {
    async create(row) { await container.items.create(row) },
    async read(id) {
      try {
        const { resource } = await withCosmosRetry(() => container.item(id, id).read<DeviceSession & { _etag: string }>())
        if (resource) return resource
      } catch (error) { if (!isNotFoundError(error)) throw error }
      // Cosmos also returns 404 for a missing database/container. Only a
      // confirmed existing container can prove the session itself is absent.
      const { resource } = await withCosmosRetry(() => container.read())
      if (!resource) throw new Error('Device session container unavailable.')
      return null
    },
    async replace(row, etag) {
      await container.item(row.id, row.id).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } })
    },
    async remove(id, etag) {
      await container.item(id, id).delete({ accessCondition: { type: 'IfMatch', condition: etag } })
    },
  }
}
function unauthorized(): never { throw new HttpError(HTTP_STATUS.unauthorized, 'Device session expired or revoked.') }
function parse(token: unknown, type: 'a' | 'r'): { id: string; secret: string } {
  if (typeof token !== 'string' || token.length !== 81) return unauthorized()
  const [prefix, id, value] = token.split('.')
  if (prefix !== `tf1${type}` || !id || !ID.test(id) || !value || !SECRET.test(value)) return unauthorized()
  return { id, secret: value }
}
function valid(row: (DeviceSession & { _etag: string }) | null, id: string, now: number) {
  if (!row || row.id !== id || row.kind !== 'device-session' || !row._etag || !isPlayerId(row.userId) ||
      (row.accountKind !== undefined && row.accountKind !== 'guest' && row.accountKind !== 'registered') ||
      !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= now) return unauthorized()
  return row
}
function reply(row: DeviceSession) {
  return { userId: row.userId, accessExpiresAt: row.accessExpiresAt, expiresAt: row.expiresAt }
}
export async function issueSession(store: SessionStore, userId: string, now = Date.now(), accountKind: AccountKind = 'registered') {
  const id = randomBytes(16).toString('hex'), access = secret(), refresh = secret()
  const row: DeviceSession = { id, kind: 'device-session', userId, accountKind, accessHash: hash(access), refreshHash: hash(refresh),
    accessExpiresAt: now + ACCESS_MS, expiresAt: now + SESSION_MS, ttl: SESSION_MS / 1000 }
  await store.create(row)
  return { ...reply(row), accessToken: `tf1a.${id}.${access}`, refreshToken: `tf1r.${id}.${refresh}` }
}
export async function sessionPrincipal(store: SessionStore, token: string, now = Date.now()) {
  const credential = parse(token, 'a')
  const row = valid(await store.read(credential.id), credential.id, now)
  const digest = hash(credential.secret)
  const current = row.accessExpiresAt > now && equal(row.accessHash, digest)
  const previous = row.previousAccessExpiresAt !== undefined && row.previousAccessExpiresAt > now &&
    row.previousAccessHash !== undefined && equal(row.previousAccessHash, digest)
  if (!current && !previous) return unauthorized()
  return { userId: row.userId, kind: row.accountKind ?? 'registered' as const }
}
export async function sessionUser(store: SessionStore, token: string, now = Date.now()) {
  return (await sessionPrincipal(store, token, now)).userId
}
/** Client persists the proposed secrets BEFORE sending. Identical retry after a lost response
 * is safe; a different rotation using a spent token is denied. All secrets are hashed at rest. */
export async function rotateSession(store: SessionStore, body: Record<string, unknown>, now = Date.now(),
  beforeRotate?: (userId: string, accountKind: AccountKind) => Promise<void>) {
  const old = parse(body.refreshToken, 'r')
  const next = parse(body.nextRefreshToken, 'r')
  const access = parse(body.nextAccessToken, 'a')
  if (old.id !== next.id || old.id !== access.id || old.secret === next.secret || old.secret === access.secret ||
      next.secret === access.secret) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid session rotation.')
  const oldHash = hash(old.secret), nextHash = hash(next.secret), accessHash = hash(access.secret)
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = valid(await store.read(old.id), old.id, now)
    const repeated = row.previousRefreshHash && equal(row.previousRefreshHash, oldHash) &&
      equal(row.refreshHash, nextHash) && equal(row.accessHash, accessHash)
    if (!repeated && !equal(row.refreshHash, oldHash)) return unauthorized()
    await beforeRotate?.(row.userId, row.accountKind ?? 'registered')
    if (repeated) return reply(row)
    const updated: DeviceSession = { id: row.id, kind: row.kind, userId: row.userId,
      ...(row.accountKind === undefined ? {} : { accountKind: row.accountKind }), refreshHash: nextHash,
      previousRefreshHash: oldHash, previousAccessHash: row.accessHash, previousAccessExpiresAt: row.accessExpiresAt,
      accessHash, accessExpiresAt: Math.min(now + ACCESS_MS, row.expiresAt),
      expiresAt: row.expiresAt, ttl: Math.max(1, Math.ceil((row.expiresAt - now) / 1000)) }
    try { await store.replace(updated, row._etag); return reply(updated) }
    catch (error) { if (!isPreconditionFailedError(error)) throw error }
  }
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Session renewal temporarily unavailable.')
}
export async function revokeSession(store: SessionStore, token: unknown, now = Date.now()) {
  const credential = parse(token, 'r')
  const digest = hash(credential.secret)
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await store.read(credential.id)
    if (!row || row.expiresAt <= now) return
    if (!equal(row.refreshHash, digest)) return unauthorized()
    try { await store.remove(row.id, row._etag); return }
    catch (error) { if (isNotFoundError(error)) return; if (!isPreconditionFailedError(error)) throw error }
  }
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Session revocation temporarily unavailable.')
}
