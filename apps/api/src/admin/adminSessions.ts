import { HTTP_STATUS } from '../http/httpStatus.js'
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'

const SESSION_MS = 30 * 24 * 60 * 60_000
const ACCESS_MS = 15 * 60_000
const CLOCK_SKEW_MS = 2 * 60_000
const ID = /^admin-[a-f0-9]{32}$/
const SECRET = /^[A-Za-z0-9_-]{43}$/
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const unauthorized = () => new HttpError(HTTP_STATUS.unauthorized, 'Admin session expired or revoked.')

export interface AdminOwner { subject: string; audience: string }
type PublicKey = { kty: 'EC'; crv: 'P-256'; x: string; y: string }
interface Access { hash: string; expiresAt: number }
export interface AdminSession {
  id: string
  kind: 'admin-session'
  adminSubject: string
  audience: string
  publicKey: PublicKey
  expiresAt: number
  proofs: { nonce: string; at: number }[]
  access: Access[]
  ttl: number
}
export interface AdminSessionStore {
  create(row: AdminSession): Promise<void>
  read(id: string): Promise<(AdminSession & { _etag: string }) | null>
  replace(row: AdminSession, etag: string): Promise<void>
  remove(id: string, etag: string): Promise<void>
}

export function adminSessionStore(config: ApiConfig): AdminSessionStore {
  const container = cosmosContainer(config, 'sessions')
  return {
    async create(row) { await container.items.create(row) },
    async read(id) {
      try {
        const { resource } = await withCosmosRetry(() => container.item(id, id).read<AdminSession & { _etag: string }>())
        if (resource) return resource
      } catch (error) { if (!isNotFoundError(error)) throw error }
      const { resource } = await withCosmosRetry(() => container.read())
      if (!resource) throw new Error('Admin session container unavailable.')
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

function publicKey(value: unknown): PublicKey {
  if (!value || typeof value !== 'object') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid device key.')
  const key = value as Record<string, unknown>
  if (key.kty !== 'EC' || key.crv !== 'P-256' || typeof key.x !== 'string' || typeof key.y !== 'string' ||
      !SECRET.test(key.x) || !SECRET.test(key.y)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid device key.')
  const normalized = { kty: 'EC', crv: 'P-256', x: key.x, y: key.y } as const
  try { createPublicKey({ key: normalized, format: 'jwk' }) }
  catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid device key.') }
  return normalized
}
function valid(row: (AdminSession & { _etag: string }) | null, id: string, owner: AdminOwner, now: number) {
  if (row?.kind !== 'admin-session' || row.id !== id || !row._etag ||
      row.adminSubject !== owner.subject || row.audience !== owner.audience ||
      !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= now) throw unauthorized()
  return row
}
function issueAccess(row: AdminSession, now: number) {
  const secret = randomBytes(32).toString('base64url')
  const accessExpiresAt = Math.min(now + ACCESS_MS, row.expiresAt)
  const access = [...row.access.filter(item => item.expiresAt > now).slice(-7), { hash: digest(secret), expiresAt: accessExpiresAt }]
  const ownerScope = digest(JSON.stringify(['studio-v1', row.audience, row.adminSubject]))
  return { row: { ...row, access }, reply: { id: row.id, ownerScope, accessToken: `tfa1.${row.id}.${secret}`, accessExpiresAt, expiresAt: row.expiresAt } }
}
export async function createAdminSession(store: AdminSessionStore, owner: AdminOwner, key: unknown, now = Date.now()) {
  const row: AdminSession = {
    id: `admin-${randomBytes(16).toString('hex')}`, kind: 'admin-session', adminSubject: owner.subject,
    audience: owner.audience, publicKey: publicKey(key), expiresAt: now + SESSION_MS,
    proofs: [], access: [], ttl: SESSION_MS / 1000,
  }
  const issued = issueAccess(row, now)
  await store.create(issued.row)
  return issued.reply
}

export async function authorizeAdminSession(store: AdminSessionStore, owner: AdminOwner, token: string, now = Date.now()) {
  const [prefix, id, secret, extra] = token.split('.')
  if (prefix !== 'tfa1' || !id || !ID.test(id) || !secret || !SECRET.test(secret) || extra !== undefined) throw unauthorized()
  const row = valid(await store.read(id), id, owner, now)
  const hash = digest(secret)
  if (!row.access.some(item => item.hash === hash && item.expiresAt > now)) throw unauthorized()
}

type ProofAction = 'refresh' | 'logout'
function readProof(body: Record<string, unknown>, now: number) {
  const { id, at, nonce, signature } = body
  if (typeof id !== 'string' || !ID.test(id) || typeof at !== 'number' || !Number.isSafeInteger(at) ||
      typeof nonce !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(nonce) ||
      typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) throw unauthorized()
  if (Math.abs(now - at) > CLOCK_SKEW_MS) throw new HttpError(HTTP_STATUS.badRequest, 'Check the date and time on your device, then retry.')
  return { id, at, nonce, signature }
}
function verifyProof(row: AdminSession, action: ProofAction, proof: ReturnType<typeof readProof>) {
  const message = ['trackforge-admin-v1', action, proof.id, String(proof.at), proof.nonce].join('\n')
  const key = createPublicKey({ key: row.publicKey, format: 'jwk' })
  if (!verify('sha256', Buffer.from(message), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(proof.signature, 'base64url'))) throw unauthorized()
  if (row.proofs.some(item => item.nonce === proof.nonce)) throw unauthorized()
}

/** Consume each signed nonce once with an ETag, retaining every still-valid proof. */
export async function useAdminProof(store: AdminSessionStore, owner: AdminOwner, action: ProofAction, body: Record<string, unknown>, now = Date.now()) {
  const proof = readProof(body, now)
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await store.read(proof.id)
    if (action === 'logout' && (!current || current.expiresAt <= now)) return undefined
    const row = valid(current, proof.id, owner, now)
    verifyProof(row, action, proof)
    try {
      if (action === 'logout') {
        await store.remove(row.id, row._etag)
        return undefined
      }
      const proofs = row.proofs.filter(item => item.at >= now - CLOCK_SKEW_MS)
      if (proofs.length >= 64) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Too many admin session renewals. Retry shortly.')
      const document: AdminSession = {
        id: row.id, kind: row.kind, adminSubject: row.adminSubject, audience: row.audience,
        publicKey: row.publicKey, expiresAt: row.expiresAt, access: row.access,
        proofs: [...proofs, { nonce: proof.nonce, at: proof.at }],
        ttl: Math.max(1, Math.ceil((row.expiresAt - now) / 1000)),
      }
      const issued = issueAccess(document, now)
      await store.replace(issued.row, row._etag)
      return issued.reply
    } catch (error) {
      if (!isPreconditionFailedError(error) && !isNotFoundError(error)) throw error
    }
  }
  throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Admin session temporarily unavailable.')
}
