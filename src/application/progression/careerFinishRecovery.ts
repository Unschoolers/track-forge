import type { KeyValueStore } from '@/application/ports/storage'
import type { CloudProgressPort } from './cloudProgressWire'
import { CloudHttpError } from './cloudHttp'
import { decodeCareerRaceId, type CareerRaceFinish, type CareerRaceReceipt } from './driverRaceTransport'
import { backupPendingFinish, readPendingFinishValue, removePendingFinish } from './pendingFinishStorage'

const PENDING_FINISH_VERSION = 1
const RETRY_DELAYS = [1000, 2000, 4000, 8000] as const
const DEFINITIVE_CONFLICTS = ['No active XP race authorization.', 'XP race authorization expired.', 'XP race finish facts changed.',
  'Verified Drift finish facts changed.', 'No matching Drift run authorization.', 'Drift run authorization expired.',
  'Drift mastery storage limit reached.']

export class CareerFinishRejection extends Error {}

export async function readCareerFinishRejection(response: Response): Promise<Error | undefined> {
  if (response.status !== 409) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  if (!body || typeof body !== 'object' || !('error' in body) || typeof body.error !== 'string' ||
      !DEFINITIVE_CONFLICTS.includes(body.error)) return undefined
  return new CareerFinishRejection(body.error)
}

export function definitiveCareerFailure(error: unknown): boolean {
  return error instanceof CloudHttpError && (error.status === 400 || error.cause instanceof CareerFinishRejection)
}

function decodeFinish(finish: Record<string, unknown>): CareerRaceFinish {
  const raceId = decodeCareerRaceId(finish)
  const { elapsedMs, competitiveWin, recoveryFree, ghostBeaten, playerTime } = finish
  if (typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) || elapsedMs <= 0 ||
      typeof competitiveWin !== 'boolean' || typeof recoveryFree !== 'boolean' || typeof ghostBeaten !== 'boolean')
    throw new Error('Invalid pending Career facts.')
  if (playerTime !== undefined && (typeof playerTime !== 'number' || !Number.isFinite(playerTime) || playerTime <= 0 ||
      Math.ceil(playerTime * 1000) !== elapsedMs)) throw new Error('Invalid pending Career time.')
  return { raceId, elapsedMs, competitiveWin, recoveryFree, ghostBeaten,
    ...(typeof playerTime === 'number' ? { playerTime } : {}) }
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type PendingDecode<F> = { readonly kind: 'valid'; readonly finish: F } | { readonly kind: 'malformed' | 'unsupported' }

function decodePending<F, R>(raw: string, protocol: FinishProtocol<F, R>): PendingDecode<F> {
  let value: unknown
  try { value = JSON.parse(raw) }
  catch { return { kind: 'malformed' } }
  if (!object(value)) return { kind: 'malformed' }
  if ('version' in value && value.version !== PENDING_FINISH_VERSION) return { kind: 'unsupported' }
  if (value.version !== PENDING_FINISH_VERSION || !object(value.finish)) return { kind: 'malformed' }
  if (protocol.hasNewerVersion?.(value.finish)) return { kind: 'unsupported' }
  try { return { kind: 'valid', finish: protocol.decode(value.finish) } }
  catch { return { kind: 'malformed' } }
}

interface FinishProtocol<F, R> {
  readonly key: string
  readonly decode: (value: Record<string, unknown>) => F
  readonly hasNewerVersion?: (value: Record<string, unknown>) => boolean
  readonly send: ((finish: F) => Promise<R>) | undefined
  readonly definitive: (error: unknown) => boolean
}

type FinishCloud = Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'rehearsalKey' | 'requiresReconnect'>
type Notify<R> = (owner: string, receipt?: R, rejected?: boolean) => void

/** Only finishes captured while online are persisted here, never offline race facts. */
export class PendingFinishRecovery<F, R> {
  private rehearsal: { owner: string; runId: string; raw: string } | undefined
  private flight: Promise<void> | undefined
  private owner: string | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private attempts = 0
  private stopped = false
  constructor(private readonly storage: KeyValueStore | undefined, private readonly cloud: FinishCloud | undefined,
    private readonly online: () => boolean, private readonly notify: Notify<R>,
    private readonly protocol: FinishProtocol<F, R>) {}

  private key(owner: string): string { return `${this.protocol.key}:${owner}` }
  private readScope(owner: string, runId: string | undefined): string | null | undefined {
    if (runId) {
      const pending = this.rehearsal
      return pending?.owner === owner && pending.runId === runId ? pending.raw : null
    }
    return this.storage && readPendingFinishValue(this.storage, this.key(owner))
  }

  blocked(owner: string): boolean {
    return this.readScope(owner, this.cloud?.rehearsalKey?.()) !== null
  }

  save(owner: string, finish: F, expectedEpoch?: number): boolean {
    const runId = this.cloud?.rehearsalKey?.()
    const epoch = expectedEpoch ?? this.cloud?.accountEpoch?.()
    if (!this.current(owner, epoch, runId)) return false
    if (this.readScope(owner, runId) !== null) return false
    const raw = JSON.stringify({ version: PENDING_FINISH_VERSION, finish })
    if (runId) { this.rehearsal = { owner, runId, raw }; return true }
    return this.storage?.set(this.key(owner), raw) === true
  }

  private updateOwner(owner: string | undefined): void {
    if (owner === this.owner) return
    this.owner = owner
    this.attempts = 0
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
  }

  inFlight(): Promise<void> | undefined { return this.flight }

  private ready(): boolean {
    return !this.stopped && !this.flight && this.online() && !this.cloud?.requiresReconnect?.() && !!this.protocol.send
  }

  retry(): void {
    if (!this.ready() || !this.cloud) return
    const runId = this.cloud.rehearsalKey?.()
    const owner = this.cloud.snapshot()?.userId
    const epoch = this.cloud.accountEpoch?.()
    this.updateOwner(owner)
    if (!owner) return
    const raw = this.readScope(owner, runId)
    if (typeof raw !== 'string') return
    const pending = decodePending(raw, this.protocol)
    if (!this.current(owner, epoch, runId)) return
    if (pending.kind === 'valid') this.flight = this.submit(owner, epoch, pending.finish, raw, runId)
    else if (pending.kind === 'malformed' && runId === undefined) this.scheduleRecovery(owner, epoch, raw)
  }

  private scheduleRecovery(owner: string, epoch: number | undefined, raw: string): void {
    const recover = () => this.recoverMalformed(owner, epoch, raw)
    if (!this.storage?.withExclusiveAccess) { recover(); return }
    this.flight = this.storage.withExclusiveAccess(this.key(owner), recover)
      .catch(() => { console.warn('Pending finish recovery lock unavailable.') })
      .finally(() => { this.flight = undefined })
  }

  private recoverMalformed(owner: string, epoch: number | undefined, raw: string): void {
    const storage = this.storage
    if (!storage || epoch === undefined) return
    const pending = () => this.pendingCurrent(owner, epoch, raw, undefined)
    if (!pending()) return
    const prefix = `${this.protocol.key}:recovery:${owner}`
    if (!backupPendingFinish(storage, prefix, raw, pending) || !pending()) return
    if (this.remove(owner, undefined)) this.attempts = 0
  }

  private current(owner: string, epoch: number | undefined, runId: string | undefined): boolean {
    const cloud = this.cloud
    return !this.stopped && !!cloud && cloud.rehearsalKey?.() === runId &&
      cloud.snapshot()?.userId === owner && cloud.accountEpoch?.() === epoch
  }

  private pendingCurrent(owner: string, epoch: number | undefined, raw: string, runId: string | undefined): boolean {
    if (!this.current(owner, epoch, runId)) return false
    return this.readScope(owner, runId) === raw && this.current(owner, epoch, runId)
  }

  private remove(owner: string, runId: string | undefined): boolean {
    if (runId) { this.rehearsal = undefined; return true }
    return this.storage !== undefined && removePendingFinish(this.storage, this.key(owner))
  }

  private send(finish: F): Promise<R> | undefined {
    // A synchronous transport failure must still settle after the in-flight guard is installed.
    try { return this.protocol.send?.(finish) }
    catch (error) { return Promise.reject(error) }
  }

  private async submit(owner: string, epoch: number | undefined, finish: F, raw: string, runId: string | undefined): Promise<void> {
    try {
      const receipt = await this.send(finish)
      if (!receipt || !this.pendingCurrent(owner, epoch, raw, runId)) return
      if (!this.remove(owner, runId)) throw new Error('Career acknowledgement could not be saved.')
      this.attempts = 0
      this.notify(owner, receipt)
    } catch (error) {
      if (!this.pendingCurrent(owner, epoch, raw, runId)) return
      if (this.protocol.definitive(error) && this.remove(owner, runId)) {
        this.attempts = 0
        this.notify(owner, undefined, true)
      } else {
        this.notify(owner)
        this.schedule(error)
      }
    } finally {
      this.flight = undefined
      if (!this.current(owner, epoch, runId)) this.retry()
    }
  }

  private schedule(error: unknown): void {
    if (this.timer || this.attempts >= RETRY_DELAYS.length || !this.online()) return
    const delay = RETRY_DELAYS[this.attempts++] ?? 1000
    const retryAt = error instanceof CloudHttpError ? error.retryAt : null
    const wait = Math.max(delay, retryAt === null ? 0 : retryAt - Date.now())
    this.timer = setTimeout(() => { this.timer = undefined; this.retry() }, wait)
  }

  destroy(): void { this.stopped = true; if (this.timer) clearTimeout(this.timer) }
}

export class CareerFinishRecovery extends PendingFinishRecovery<CareerRaceFinish, CareerRaceReceipt> {
  constructor(storage: KeyValueStore | undefined, cloud: (FinishCloud & Pick<CloudProgressPort, 'finishCareerRace'>) | undefined,
    online: () => boolean, notify: Notify<CareerRaceReceipt>) {
    super(storage, cloud, online, notify, { key: 'trackforge-career-pending-v1', decode: decodeFinish,
      send: cloud?.finishCareerRace?.bind(cloud), definitive: definitiveCareerFailure })
  }
}
