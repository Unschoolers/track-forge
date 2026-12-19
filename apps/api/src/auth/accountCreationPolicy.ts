import { createHmac } from 'node:crypto'
import { DEFAULT_ACCOUNT_CREATION_RULES, type AccountCreationRules } from '../../../../src/domain/progression/accountCreationRules.js'
import { isIP } from 'node:net'
import type { HttpRequest } from '@azure/functions'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { accountCreationRateStore, type AccountCreationLimit, type AccountCreationRateStore } from './accountCreationStore.js'
import { accountCreationSettings } from './accountCreationConfig.js'

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000
const MONTH_MS = 2_592_000_000
const INSTALLATION = /^[a-f0-9]{32}$/
const SECRET = /^[a-f0-9]{64}$/
const IPV4_VERSION = 4
const IPV6_VERSION = 6
const IPV6_GROUPS = 8
const IPV6_MAPPED_PREFIX_GROUPS = 6
const IPV6_NETWORK_GROUPS = 4
const IPV6_MAPPED_BYTE_MASK = 255
const IPV6_MAPPED_BYTE_SHIFT = 8

export interface AccountCreationScope {
  readonly network: string
  readonly installation?: string
}
export type AccountCreationAdmission = (candidate: string) => Promise<void>

function ipv6Network(address: string): string {
  const normalized = new URL(`http://[${address}]/`).hostname.slice(1, -1)
  const [left = '', right] = normalized.split('::')
  const prefix = left ? left.split(':') : []
  const suffix = right ? right.split(':') : []
  const groups = right === undefined ? prefix : [...prefix, ...Array<string>(IPV6_GROUPS - prefix.length - suffix.length).fill('0'), ...suffix]
  if (groups.slice(0, IPV6_MAPPED_PREFIX_GROUPS).join(':') === '0:0:0:0:0:ffff') {
    return ['ipv4', ...groups.slice(IPV6_MAPPED_PREFIX_GROUPS).flatMap(group => [
      Number.parseInt(group, 16) >>> IPV6_MAPPED_BYTE_SHIFT, Number.parseInt(group, 16) & IPV6_MAPPED_BYTE_MASK,
    ])].join(':')
  }
  return `ipv6:${groups.slice(0, IPV6_NETWORK_GROUPS).join(':')}`
}

/** Direct Azure App Service ingress overwrites Client-IP. Never trust the
 * caller-controlled X-Forwarded-For chain. Unknown addresses share a quota. */
function networkScope(raw: string | null): string {
  if (!raw || raw.includes(',') || raw.includes('%')) return 'unknown'
  const address = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(raw)?.[1] ??
    /^(\d+\.\d+\.\d+\.\d+):\d{1,5}$/.exec(raw)?.[1] ?? raw
  if (isIP(address) === IPV4_VERSION) return `ipv4:${address.split('.').join(':')}`
  if (isIP(address) === IPV6_VERSION) return ipv6Network(address)
  return 'unknown'
}

export function accountCreationScope(headers: Pick<Headers, 'get'>): AccountCreationScope {
  const installation = headers.get('x-trackforge-installation')
  return { network: networkScope(headers.get('client-ip')),
    ...(installation && INSTALLATION.test(installation) ? { installation } : {}) }
}

function rateKey(secret: string, namespace: string, value: string): string {
  return createHmac('sha256', Buffer.from(secret, 'hex')).update(JSON.stringify(['account-creation-v1', namespace, value])).digest('hex')
}

async function requireCapacity(store: AccountCreationRateStore, key: string, limits: readonly AccountCreationLimit[],
  now: number, operationId: string): Promise<void> {
  if (!await store.consume(key, limits, now, operationId))
    throw new HttpError(HTTP_STATUS.tooManyRequests, 'Too many new accounts. Please try again later.')
}

/** Reserve attempts, not completions: cross-partition writes are not atomic,
 * so partial reservations deliberately remain charged until expiration.
 * The candidate is a server-derived, provider-scoped stable owner identifier. */
export async function admitAccountCreation(store: AccountCreationRateStore, scope: AccountCreationScope,
  candidate: string, secret: string, context: { now?: number; rules?: AccountCreationRules } = {}): Promise<void> {
  const { now = Date.now(), rules = DEFAULT_ACCOUNT_CREATION_RULES } = context
  if (!SECRET.test(secret)) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Account creation temporarily unavailable.')
  const operationId = rateKey(secret, 'candidate', candidate)
  const attemptId = rateKey(secret, 'attempt', JSON.stringify([candidate, scope.network, scope.installation ?? null]))
  // Check network before global to avoid a single source starving global capacity.
  // Reserve global capacity before creating any longer-lived installation records.
  await requireCapacity(store, rateKey(secret, 'network', scope.network), [{ windowMs: HOUR_MS, maximum: rules.networkPerHour }], now, attemptId)
  await requireCapacity(store, rateKey(secret, 'global', 'all'), [{ windowMs: HOUR_MS, maximum: rules.globalPerHour }], now, attemptId)
  if (scope.installation)
    await requireCapacity(store, rateKey(secret, 'installation', scope.installation), [
      { windowMs: DAY_MS, maximum: rules.installationPerDay }, { windowMs: MONTH_MS, maximum: rules.installationPerMonth },
    ], now, operationId)
}

export function accountCreationAdmission(config: ApiConfig, request: HttpRequest, provider: 'guest' | 'google' | 'email'): AccountCreationAdmission {
  return async candidate => {
    const { rules } = await accountCreationSettings(config)
    await admitAccountCreation(accountCreationRateStore(config), accountCreationScope(request.headers),
      `${provider}:${candidate}`, process.env.TRACKFORGE_ACCOUNT_CREATION_KEY ?? '', { rules })
  }
}

/** Numeric Google owners created before binding records existed may already
 * have durable player progression. Grandfather those without a broad scan. */
async function hasLegacyProgress(config: ApiConfig, subject: string): Promise<boolean> {
  try {
    const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item('progress', subject).read<{ id: string; userId: string }>())
    return resource?.id === 'progress' && resource.userId === subject
  } catch (error) {
    if (isNotFoundError(error)) return false
    throw error
  }
}

export function googleAccountCreationAdmission(config: ApiConfig, request: HttpRequest): AccountCreationAdmission {
  const admit = accountCreationAdmission(config, request, 'google')
  return async subject => { if (!await hasLegacyProgress(config, subject)) await admit(subject) }
}
