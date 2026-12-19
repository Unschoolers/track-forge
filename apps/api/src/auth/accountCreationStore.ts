import { RateLimiterRes, RateLimiterStoreAbstract } from 'rate-limiter-flexible'
import { MAX_ACCOUNT_CREATION_LIMIT } from '../../../../src/domain/progression/accountCreationRules.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const MAX_WINDOW_MS = 2_592_000_000
const MAX_POINTS = MAX_ACCOUNT_CREATION_LIMIT
const MAX_LIMITS = 8
const MAX_WRITE_ATTEMPTS = 8
const MILLISECONDS_PER_SECOND = 1_000
const HASH_KEY = /^[a-f0-9]{64}$/
const KIND = 'account-creation-rate'

export interface AccountCreationLimit {
  readonly windowMs: number
  readonly maximum: number
}
export interface AccountCreationRateStore {
  consume(key: string, limits: readonly AccountCreationLimit[], now: number, operationId: string): Promise<boolean>
}

interface CounterRow {
  id: string
  kind: typeof KIND
  points: number
  startedAt: number
  expiresAt: number
  operations: string[]
  ttl: number
}
interface StoredCounter extends CounterRow { _etag: string }
interface CounterResult { points: number; msBeforeNext: number; first: boolean }
interface ConsumeContext { now: number; operationId: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
function validContext(value: unknown): value is ConsumeContext {
  return isRecord(value) && typeof value.now === 'number' && Number.isSafeInteger(value.now) && value.now >= 0 &&
    typeof value.operationId === 'string' && HASH_KEY.test(value.operationId)
}
function validateRequest(key: string, limits: readonly AccountCreationLimit[], now: number, operationId: string): void {
  if (!HASH_KEY.test(key) || !validContext({ now, operationId }) || now > Number.MAX_SAFE_INTEGER - MAX_WINDOW_MS || limits.length === 0 ||
      limits.length > MAX_LIMITS || limits.some(limit =>
        !Number.isSafeInteger(limit.windowMs) || limit.windowMs <= 0 || limit.windowMs > MAX_WINDOW_MS ||
        !Number.isSafeInteger(limit.maximum) || limit.maximum <= 0 || limit.maximum > MAX_POINTS)) {
    throw new Error('Invalid account creation rate limit request.')
  }
}
function validTiming(value: Record<string, unknown>): value is Record<string, unknown> & Pick<CounterRow, 'startedAt' | 'expiresAt' | 'ttl'> {
  return typeof value.startedAt === 'number' && Number.isSafeInteger(value.startedAt) && value.startedAt >= 0 &&
    typeof value.expiresAt === 'number' && Number.isSafeInteger(value.expiresAt) && value.expiresAt > value.startedAt &&
    typeof value.ttl === 'number' && Number.isSafeInteger(value.ttl) && value.ttl > 0
}

function validUsage(value: Record<string, unknown>): value is Record<string, unknown> & Pick<CounterRow, 'points' | 'operations'> {
  return typeof value.points === 'number' && Number.isSafeInteger(value.points) && value.points >= 0 && value.points <= MAX_POINTS &&
    Array.isArray(value.operations) && value.operations.length === value.points &&
    value.operations.every(operation => typeof operation === 'string' && HASH_KEY.test(operation)) &&
    new Set(value.operations).size === value.operations.length
}

function parseCounter(value: unknown, id: string): StoredCounter {
  if (!isRecord(value) || value.id !== id || value.kind !== KIND ||
      typeof value._etag !== 'string' || !value._etag || !validTiming(value) || !validUsage(value))
    throw new Error('Invalid stored account creation rate limit.')
  return { id, kind: KIND, points: value.points, startedAt: value.startedAt, expiresAt: value.expiresAt,
    operations: value.operations, ttl: value.ttl, _etag: value._etag }
}

interface CounterMutation extends ConsumeContext {
  id: string
  points: number
  duration: number
  maximum: number
  forceExpire: boolean
}
interface CounterPlan { row?: CounterRow; result: CounterResult }

function counterPlan(previous: StoredCounter | null, request: CounterMutation): CounterPlan {
  const { id, points, duration, maximum, forceExpire, now, operationId } = request
  const active = previous && !forceExpire && now < previous.expiresAt ? previous : null
  if (active && now < active.startedAt) return { result: { points: maximum + 1, msBeforeNext: duration, first: false } }
  if (active?.operations.includes(operationId)) return { result: { points: active.points, msBeforeNext: active.expiresAt - now, first: false } }
  const count = (active?.points ?? 0) + points
  const expiresAt = active?.expiresAt ?? now + duration
  // Saturation bounds stored receipts; the library decides whether to reject.
  const result = { points: count, msBeforeNext: expiresAt - now, first: !active }
  if (count > maximum) return { result }
  const row: CounterRow = { id, kind: KIND, points: count, startedAt: active?.startedAt ?? now, expiresAt,
    operations: [...(active?.operations ?? []), operationId], ttl: Math.ceil((expiresAt - now) / MILLISECONDS_PER_SECOND) }
  return { row, result }
}

/** Atomic Cosmos adapter for the library's fixed-window counter. No insurance limiter is configured. */
class CosmosAccountLimiter extends RateLimiterStoreAbstract {
  constructor(private readonly container: ReturnType<typeof cosmosContainer>, limit: AccountCreationLimit) {
    super({ storeClient: container, points: limit.maximum, duration: limit.windowMs / MILLISECONDS_PER_SECOND,
      keyPrefix: `account-creation:${limit.windowMs}` })
  }

  async readCounter(id: string): Promise<StoredCounter | null> {
    try {
      const { resource } = await withCosmosRetry(() => this.container.item(id, id).read())
      return resource === undefined ? null : parseCounter(resource, id)
    } catch (error) {
      if (isNotFoundError(error)) return null
      throw error
    }
  }

  _getRateLimiterRes(_key: string, _changed: number, result: CounterResult): RateLimiterRes {
    return new RateLimiterRes(Math.max(this.points - result.points, 0), result.msBeforeNext, result.points, result.first)
  }

  private async writeCounter(row: CounterRow, previous: StoredCounter | null): Promise<boolean> {
    try {
      if (previous) {
        await this.container.item(row.id, row.id).replace(row, { accessCondition: { type: 'IfMatch', condition: previous._etag } })
      } else {
        await this.container.items.create(row)
      }
      return true
    } catch (error) {
      if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) return false
      throw error
    }
  }

  async _upsert(id: string, points: number, duration: number, forceExpire = false, options: unknown = {}): Promise<CounterResult> {
    // This adapter is private and only supports one creation reservation per operation.
    if (!validContext(options) || points !== 1 || !Number.isSafeInteger(duration) || duration <= 0)
      throw new Error('Invalid account limiter operation.')
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      const previous = await this.readCounter(id)
      const plan = counterPlan(previous, { id, points, duration, forceExpire, maximum: this.points, ...options })
      if (!plan.row || await this.writeCounter(plan.row, previous)) return plan.result
    }
    throw new Error('Account creation rate limit temporarily unavailable.')
  }

  async _get(id: string): Promise<CounterResult | null> {
    const row = await this.readCounter(id)
    const now = Date.now()
    return row && now < row.expiresAt ? { points: row.points, msBeforeNext: row.expiresAt - now, first: false } : null
  }

  async _delete(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
      const row = await this.readCounter(id)
      if (!row) return false
      try {
        await this.container.item(id, id).delete({ accessCondition: { type: 'IfMatch', condition: row._etag } })
        return true
      } catch (error) {
        if (isNotFoundError(error)) return false
        if (!isPreconditionFailedError(error)) throw error
      }
    }
    throw new Error('Account creation rate limit temporarily unavailable.')
  }
}

/** Limits are fixed windows anchored at the first admitted operation for each key and policy. */
export function accountCreationRateStore(config: ApiConfig): AccountCreationRateStore {
  const container = cosmosContainer(config, 'sessions')
  return {
    async consume(key, limits, now, operationId) {
      validateRequest(key, limits, now, operationId)
      for (const limit of limits) {
        const limiter = new CosmosAccountLimiter(container, limit)
        try {
          await limiter.consume(key, 1, { now, operationId })
        } catch (error) {
          if (error instanceof RateLimiterRes) return false
          throw error
        }
      }
      return true
    },
  }
}
