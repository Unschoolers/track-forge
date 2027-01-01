import { GAME_NAME } from '@/domain/gameBrand'
import { REWARD_FAILURE_HEADER, REWARD_FAILURE_STAGES, type RewardFailureStage } from '../../domain/progression/rewardFailure'
/** HTTP-only failure categories. Never put a credential, URL query, or response body in diagnostics. */
export type CloudHttpCategory = 'network' | 'timeout' | 'cancelled' | 'authentication' | 'denied' |
  'conflict' | 'throttled' | 'server' | 'not-found' | 'invalid-payload' | 'http'
export class CloudHttpError extends Error {
  constructor(readonly category: CloudHttpCategory, readonly status: number | null = null,
    readonly retryAt: number | null = null, options?: ErrorOptions) {
    super(category === 'network' ? 'Cloud network error.' : category === 'timeout' ? 'Cloud request timed out.' :
      category === 'cancelled' ? 'Cloud request cancelled.' : category === 'invalid-payload' ? 'Invalid cloud response.' :
      status === 426 ? `Update ${GAME_NAME} to the latest version (HTTP 426).` : `Cloud request failed (HTTP ${status}).`, options)
  }
}
const rewardTimingMetrics = ['reward-auth', 'reward-podium', 'reward-entitlements', 'reward-total'] as const
type RewardServerTiming = Partial<Record<typeof rewardTimingMetrics[number], number>>

/** Accept only fixed metric names and bounded integer milliseconds. */
export function readServerTiming<T extends string>(header: string | null, metrics: readonly T[]): Partial<Record<T, number>> {
  const result: Partial<Record<T, number>> = {}
  for (const metric of metrics) {
    const value = header?.split(',').find(part => part.trim().startsWith(`${metric};dur=`))?.trim().slice(metric.length + 5)
    if (value === undefined || !/^\d{1,7}$/.test(value)) continue
    result[metric] = Number(value)
  }
  return result
}

type PersonalSyncOperation = 'list' | 'download' | 'upload' | 'received-replay'
export interface CloudHttpDiagnostic {
  readonly route: string
  readonly syncKind?: 'track' | 'score' | 'ghost'
  readonly syncOperation?: PersonalSyncOperation
  readonly method: string
  readonly status: number | null
  readonly category: CloudHttpCategory | 'success'
  readonly attempts: number
  readonly durationMs: number
  readonly serverMs?: RewardServerTiming
  readonly rewardFailureStage?: RewardFailureStage
  readonly nextRetryAt: number | null
  readonly at: number
}
export interface CloudHttpDiagnostics {
  readonly recent: readonly CloudHttpDiagnostic[]
  readonly lastSuccessAt: number | null
}
export interface CloudHttpOptions {
  readonly maxAttempts?: number
  readonly timeoutMs?: number
  readonly now?: () => number
  readonly random?: () => number
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}
function abortReason(signal: AbortSignal) { return signal.reason ?? new CloudHttpError('cancelled') }

/** Bound both fetch and body consumption, including fetch implementations that
 * ignore AbortSignal. The work must not apply state before its caller checks the epoch. */
export async function withCloudDeadline<T>(signals: readonly (AbortSignal | undefined)[], timeoutMs: number,
  work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController()
  const listeners = signals.flatMap(signal => {
    if (!signal) return []
    const abort = () => controller.abort(abortReason(signal))
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    return [{ signal, abort }]
  })
  const signal = controller.signal
  const timer = setTimeout(() => controller.abort(new CloudHttpError('timeout')), timeoutMs)
  try {
    signal.throwIfAborted()
    return await new Promise<T>((resolve, reject) => {
      const abort = () => reject(abortReason(signal))
      signal.addEventListener('abort', abort, { once: true })
      let pending: Promise<T>
      try { pending = work(signal) }
      catch (error) { pending = Promise.reject(error) }
      void pending.then(value => {
        signal.removeEventListener('abort', abort)
        if (signal.aborted) reject(abortReason(signal))
        else resolve(value)
      }, error => {
        signal.removeEventListener('abort', abort)
        reject(signal.aborted ? abortReason(signal) : error)
      })
    })
  } finally {
    clearTimeout(timer)
    for (const { signal, abort } of listeners) signal.removeEventListener('abort', abort)
  }
}
function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(abortReason(signal)); return }
    const abort = () => { clearTimeout(timer); reject(abortReason(signal)) }
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve() }, ms)
    signal.addEventListener('abort', abort, { once: true })
  })
}
function category(status: number): CloudHttpCategory {
  if (status === 401) return 'authentication'
  if (status === 403) return 'denied'
  if (status === 409 || status === 412) return 'conflict'
  if (status === 404) return 'not-found'
  if (status === 429) return 'throttled'
  if (status >= 500) return 'server'
  if (status === 408) return 'timeout'
  return 'http'
}
function retryAfter(value: string | null, now: number): number | null {
  if (!value) return null
  const seconds = /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - now
  return Number.isFinite(seconds) && Number.isFinite(now + Math.max(0, seconds)) ? now + Math.max(0, seconds) : null
}
function transient(error: CloudHttpError) {
  return ['network', 'timeout', 'throttled', 'server'].includes(error.category)
}
const routes = new Set(['session', 'inventory', 'initialize', 'activity', 'claim', 'paint', 'outfit',
  'driver-drift-start', 'driver-drift-finish', 'driver-start', 'driver-finish', 'driver-receipt', 'driver-claim', 'driving-time',
  'paint-history', 'events', 'push-devices', 'personal-sync', 'tracks/backup', 'tracks/library', 'tracks/validate', 'records/leaderboard',
  'records/ghost', 'profile/name', 'profile/name/ensure', 'friends', 'inbox', 'inbox/challenges', 'cup-leaderboard', 'weekly-cup', 'weekly-cup/course', 'weekly-cup/practice', 'rewards', 'rewards/reconcile', 'auth/exchange', 'auth/refresh', 'auth/logout'])
const safeRoute = (path: string) => {
  const route = path.split('?')[0] ?? ''
  return routes.has(route) ? route : 'other'
}
// Only fixed operation/category labels are exported; never copy query values.
function personalSyncDiagnostic(path: string, route: string, method: string): Pick<CloudHttpDiagnostic, 'syncKind' | 'syncOperation'> {
  if (route !== 'personal-sync') return {}
  const query = new URLSearchParams(path.split('?')[1])
  const kind = query.get('kind')
  const syncKind = kind === 'track' || kind === 'score' || kind === 'ghost' ? kind : undefined
  const syncOperation: PersonalSyncOperation = method === 'POST' ? 'upload'
    : query.get('action') === 'received-challenge' ? 'received-replay'
    : query.has('id') ? 'download' : 'list'
  return { ...(syncKind ? { syncKind } : {}), syncOperation }
}
interface CloudAttemptMetadata {
  status: number | null
  serverMs?: RewardServerTiming
  rewardFailureStage?: RewardFailureStage
}

type ResponseDecoder<T> = (response: Response) => Promise<T>
type ErrorReader = (response: Response) => Promise<Error | undefined>
type AttemptRecorder = (attempt: number, status: number | null, category: CloudHttpDiagnostic['category'],
  nextRetryAt: number | null, metadata: CloudAttemptMetadata) => void

interface CloudRequest<T> {
  readonly path: string
  readonly init: RequestInit
  readonly decode: ResponseDecoder<T>
  readonly readError: ErrorReader | undefined
}

interface RetryContext {
  readonly parents: readonly (AbortSignal | undefined)[]
  readonly maxAttempts: number
  readonly record: AttemptRecorder
}

function readAttemptMetadata(response: Response, route: string, metadata: CloudAttemptMetadata): void {
  metadata.status = response.status
  if (route !== 'rewards/reconcile') return
  if (!response.ok) {
    const stage = response.headers.get(REWARD_FAILURE_HEADER)
    const failureStage = REWARD_FAILURE_STAGES.find(value => value === stage)
    if (failureStage !== undefined) metadata.rewardFailureStage = failureStage
  }
  const timing = readServerTiming(response.headers.get('Server-Timing'), rewardTimingMetrics)
  if (Object.keys(timing).length) metadata.serverMs = timing
}

export class CloudHttpTransport {
  private recent: CloudHttpDiagnostic[] = []
  private lastSuccessAt: number | null = null
  private epoch = 0
  private readonly now: () => number
  private readonly random: () => number
  private readonly sleep: NonNullable<CloudHttpOptions['sleep']>
  private readonly timeoutMs: number
  private readonly maxAttempts: number
  constructor(private readonly baseUrl: string, private readonly fetcher: typeof fetch,
    options: CloudHttpOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.random = options.random ?? Math.random
    this.sleep = options.sleep ?? delay
    this.timeoutMs = options.timeoutMs ?? 12_000
    this.maxAttempts = options.maxAttempts ?? 3
  }
  reset() { ++this.epoch; this.recent = []; this.lastSuccessAt = null }
  diagnostics(): CloudHttpDiagnostics { return { recent: [...this.recent], lastSuccessAt: this.lastSuccessAt } }

  async send<T>(path: string, init: RequestInit, decode: ResponseDecoder<T>,
    signals: readonly (AbortSignal | undefined)[] = [], readError?: ErrorReader): Promise<T> {
    const method = (init.method ?? 'GET').toUpperCase()
    const route = safeRoute(path)
    const context: RetryContext = {
      parents: [...signals, init.signal ?? undefined],
      maxAttempts: ['GET', 'HEAD'].includes(method) ? this.maxAttempts : 1,
      record: this.createRecorder(path, route, method),
    }
    const request: CloudRequest<T> = { path, init, decode, readError }
    for (let attempt = 1; ; attempt++) {
      const metadata: CloudAttemptMetadata = { status: null }
      try {
        const result = await this.performAttempt(request, context.parents, route, metadata)
        for (const signal of context.parents) signal?.throwIfAborted()
        context.record(attempt, metadata.status, 'success', null, metadata)
        return result
      } catch (error) {
        await this.retryFailure(context, attempt, metadata, error)
      }
    }
  }

  private createRecorder(path: string, route: string, method: string): AttemptRecorder {
    const syncDiagnostic = personalSyncDiagnostic(path, route, method)
    const started = this.now()
    const epoch = this.epoch
    return (attempts, status, category, nextRetryAt, metadata) => {
      if (epoch !== this.epoch) return
      const at = this.now()
      const { serverMs, rewardFailureStage } = metadata
      this.recent = [...this.recent.slice(-15), { route, ...syncDiagnostic, method, attempts, status, category,
        durationMs: Math.max(0, at - started), ...(serverMs ? { serverMs } : {}), ...(rewardFailureStage ? { rewardFailureStage } : {}), nextRetryAt, at }]
      if (category === 'success') this.lastSuccessAt = at
    }
  }

  private async fetchResponse(path: string, init: RequestInit, signal: AbortSignal): Promise<Response> {
    try {
      return await this.fetcher.call(globalThis, `${this.baseUrl.replace(/\/$/, '')}/trackforge/${path}`, {
        ...init, signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
      })
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof CloudHttpError) throw error
      throw new CloudHttpError('network', null, null, { cause: error })
    }
  }

  private performAttempt<T>(request: CloudRequest<T>, parents: RetryContext['parents'],
    route: string, metadata: CloudAttemptMetadata): Promise<T> {
    return withCloudDeadline(parents, this.timeoutMs, async signal => {
      const response = await this.fetchResponse(request.path, request.init, signal)
      signal.throwIfAborted()
      readAttemptMetadata(response, route, metadata)
      return this.decodeResponse(response, signal, request.decode, request.readError)
    })
  }

  private async retryFailure(context: RetryContext, attempt: number, metadata: CloudAttemptMetadata, error: unknown): Promise<void> {
    const { parents, maxAttempts, record } = context
    const aborted = parents.find(signal => signal?.aborted)
    if (aborted) {
      record(attempt, metadata.status, 'cancelled', null, metadata)
      throw abortReason(aborted)
    }
    if (!(error instanceof CloudHttpError)) {
      record(attempt, metadata.status, 'invalid-payload', null, metadata)
      throw error
    }
    const backoff = Math.round(250 * 2 ** (attempt - 1) * (0.75 + this.random() * 0.5))
    const wait = Math.max(backoff, (error.retryAt ?? 0) - this.now())
    const retry = transient(error) && attempt < maxAttempts && wait <= 3_000
    const status = error.status ?? metadata.status
    record(attempt, status, error.category, retry ? this.now() + wait : error.retryAt, metadata)
    if (!retry) throw error
    try {
      await withCloudDeadline(parents, wait + 1_000, signal => this.sleep(wait, signal))
    } catch (sleepError) {
      record(attempt, status, parents.some(signal => signal?.aborted) ? 'cancelled' : 'timeout', null, metadata)
      throw sleepError
    }
  }

  private async decodeResponse<T>(response: Response, signal: AbortSignal, decode: (response: Response) => Promise<T>, readError?: (response: Response) => Promise<Error | undefined>): Promise<T> {
    const status = response.status
    if (!response.ok) {
      const retryAt = retryAfter(response.headers.get('Retry-After'), this.now())
      const cause = await readError?.(response)
      // Don't wait for an unneeded error body, but release its resources.
      if (response.body && !response.bodyUsed) void response.body.cancel().catch(() => undefined)
      throw new CloudHttpError(category(status), status, retryAt, cause ? { cause } : undefined)
    }
    try { return await decode(response) }
    catch (error) {
      signal.throwIfAborted()
      // A stream can fail after headers have arrived. JSON syntax/schema
      // failures are not retryable, but a broken stream is a network failure.
      if (error instanceof TypeError) throw new CloudHttpError('network', status, null, { cause: error })
      throw new CloudHttpError('invalid-payload', status, null, { cause: error })
    }
  }

}
