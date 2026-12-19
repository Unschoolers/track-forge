import {
  DEFAULT_ACCOUNT_CREATION_RULES, decodeAccountCreationRules, decodeAccountCreationSettings,
  type AccountCreationSettings,
} from '../../../../src/domain/progression/accountCreationRules.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'

const POLICY_ID = 'account-creation-policy-v1'
const POLICY_KIND = 'account-creation-policy-v1'
const CACHE_MS = 30_000
const CACHE = new Map<string, { settings: AccountCreationSettings; expiresAt: number }>()
type Container = ReturnType<typeof cosmosContainer>

function cacheKey(config: ApiConfig): string {
  return JSON.stringify([config.cosmosEndpoint, config.databaseId])
}

function cacheSettings(config: ApiConfig, settings: AccountCreationSettings, now: number): void {
  const key = cacheKey(config)
  const existing = CACHE.get(key)
  // A read started before a concurrent update must not overwrite its newer revision.
  if (!existing || existing.settings.revision <= settings.revision)
    CACHE.set(key, { settings: structuredClone(settings), expiresAt: now + CACHE_MS })
}

function parsePolicy(value: unknown): { settings: AccountCreationSettings; etag: string } {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid account creation policy.')
  const row = value as Record<string, unknown>
  const settings = decodeAccountCreationSettings({ revision: row.revision, rules: row.rules })
  if (row.id !== POLICY_ID || row.kind !== POLICY_KIND || row.ttl !== -1 ||
      typeof row._etag !== 'string' || !row._etag || !settings)
    throw new Error('Invalid account creation policy.')
  return { settings, etag: row._etag }
}

async function readPolicy(container: Container): Promise<ReturnType<typeof parsePolicy> | null> {
  try {
    const { resource } = await withCosmosRetry(() => container.item(POLICY_ID, POLICY_ID).read())
    if (resource !== undefined) return parsePolicy(resource)
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
  // A 404 may mean the container itself is unavailable.
  const { resource } = await withCosmosRetry(() => container.read())
  if (!resource) throw new Error('Account creation policy container unavailable.')
  return null
}

function defaults(): AccountCreationSettings {
  return { revision: 0, rules: { ...DEFAULT_ACCOUNT_CREATION_RULES } }
}

/** Always reads storage, including for the administrator. */
export async function freshAccountCreationSettings(config: ApiConfig): Promise<AccountCreationSettings> {
  const policy = await readPolicy(cosmosContainer(config, 'sessions'))
  const settings = policy?.settings ?? defaults()
  cacheSettings(config, settings, Date.now())
  return structuredClone(settings)
}

/** Per-instance cache. Expired entries never serve as a fallback after a storage failure. */
export async function accountCreationSettings(config: ApiConfig, now = Date.now()): Promise<AccountCreationSettings> {
  const cached = CACHE.get(cacheKey(config))
  if (cached && now < cached.expiresAt) return structuredClone(cached.settings)
  const policy = await readPolicy(cosmosContainer(config, 'sessions'))
  const settings = policy?.settings ?? defaults()
  cacheSettings(config, settings, now)
  return structuredClone(settings)
}

function conflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Account creation policy changed. Reload and retry.')
}

export async function updateAccountCreationSettings(config: ApiConfig, expectedRevision: unknown, rawRules: unknown): Promise<AccountCreationSettings> {
  const rules = decodeAccountCreationRules(rawRules)
  if (!Number.isSafeInteger(expectedRevision) || typeof expectedRevision !== 'number' ||
      expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER || !rules)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid account creation policy.')
  const container = cosmosContainer(config, 'sessions')
  const current = await readPolicy(container)
  if ((current?.settings.revision ?? 0) !== expectedRevision) return conflict()
  const settings = { revision: expectedRevision + 1, rules }
  const row = { id: POLICY_ID, kind: POLICY_KIND, ttl: -1, ...settings }
  try {
    if (current) {
      await container.item(POLICY_ID, POLICY_ID).replace(row, { accessCondition: { type: 'IfMatch', condition: current.etag } })
    } else {
      await container.items.create(row)
    }
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) return conflict()
    throw error
  }
  cacheSettings(config, settings, Date.now())
  return structuredClone(settings)
}
