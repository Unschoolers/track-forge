import type { KeyValueStore } from '@/application/ports/storage'
import type { CloudProgressPort } from './cloudProgressWire'
import { CloudHttpError } from './cloudHttp'
import { decodeCareerRaceId, type CareerRaceFinish, type CareerRaceReceipt } from './driverRaceTransport'

const RETRY_DELAYS = [1000, 2000, 4000, 8000] as const
const DEFINITIVE_CONFLICTS = ['No active XP race authorization.', 'XP race authorization expired.', 'XP race finish facts changed.']

export class CareerFinishRejection extends Error {}

export async function readCareerFinishRejection(response: Response): Promise<Error | undefined> {
  if (response.status !== 409) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  if (!body || typeof body !== 'object' || !('error' in body) || typeof body.error !== 'string' ||
      !DEFINITIVE_CONFLICTS.includes(body.error)) return undefined
  return new CareerFinishRejection(body.error)
}

function definitive(error: unknown): boolean {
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

function decodePending(raw: string): CareerRaceFinish {
  const value: unknown = JSON.parse(raw)
  if (!object(value) || value.version !== 1 || !object(value.finish))
    throw new Error('Invalid pending Career finish.')
  return decodeFinish(value.finish)
}

/** Only finishes captured while online are persisted here, never offline race facts. */
export class CareerFinishRecovery {
  private rehearsal: { owner: string; runId: string; raw: string } | undefined
  private flight = false
  private owner: string | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private attempts = 0
  private stopped = false
  constructor(private readonly storage: KeyValueStore | undefined, private readonly cloud: CloudProgressPort | undefined,
    private readonly online: () => boolean, private readonly notify: (owner: string, receipt?: CareerRaceReceipt, rejected?: boolean) => void) {}

  private key(owner: string): string { return `trackforge-career-pending-v1:${owner}` }
  private read(owner: string): { readonly ok: true; readonly value: string | null } | { readonly ok: false } {
    const runId = this.cloud?.rehearsalKey?.()
    if (runId) {
      const pending = this.rehearsal
      return { ok: true, value: pending?.owner === owner && pending.runId === runId ? pending.raw : null }
    }
    if (!this.storage) return { ok: false }
    return this.storage.getChecked?.(this.key(owner)) ?? { ok: true, value: this.storage.get(this.key(owner)) }
  }

  blocked(owner: string): boolean {
    const saved = this.read(owner)
    return !saved.ok || saved.value !== null
  }

  save(owner: string, finish: CareerRaceFinish): boolean {
    if (this.blocked(owner)) return false
    const raw = JSON.stringify({ version: 1, finish })
    const runId = this.cloud?.rehearsalKey?.()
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

  private pendingFinish(owner: string): { raw: string; finish: CareerRaceFinish } | undefined {
    const saved = this.read(owner)
    if (!saved.ok || !saved.value) return
    try { return { raw: saved.value, finish: decodePending(saved.value) } }
    catch (error) { console.warn('Pending Career finish could not be decoded.', error) }
  }

  retry(): void {
    if (this.stopped || this.flight || !this.online() || this.cloud?.requiresReconnect?.()) return
    const owner = this.cloud?.snapshot()?.userId
    this.updateOwner(owner)
    if (!owner || (!this.storage && !this.cloud?.rehearsalKey?.()) || !this.cloud?.finishCareerRace) return
    const pending = this.pendingFinish(owner)
    if (!pending || this.cloud.snapshot()?.userId !== owner) return
    const epoch = this.cloud.accountEpoch?.()
    this.flight = true
    void this.submit(owner, epoch, pending.finish, pending.raw)
  }

  private current(owner: string, epoch: number | undefined): boolean {
    return !this.stopped && this.cloud?.snapshot()?.userId === owner && this.cloud.accountEpoch?.() === epoch
  }

  private pendingCurrent(owner: string, epoch: number | undefined, raw: string): boolean {
    const saved = this.read(owner)
    return this.current(owner, epoch) && saved.ok && saved.value === raw
  }

  private remove(owner: string): boolean {
    if (this.cloud?.rehearsalKey?.()) { this.rehearsal = undefined; return true }
    return this.storage?.remove(this.key(owner)) === true
  }

  private async submit(owner: string, epoch: number | undefined, finish: CareerRaceFinish, raw: string): Promise<void> {
    try {
      const receipt = await this.cloud?.finishCareerRace?.(finish)
      if (!receipt || !this.pendingCurrent(owner, epoch, raw)) return
      if (!this.remove(owner)) throw new Error('Career acknowledgement could not be saved.')
      this.attempts = 0
      this.notify(owner, receipt)
    } catch (error) {
      if (!this.pendingCurrent(owner, epoch, raw)) return
      if (definitive(error) && this.remove(owner)) {
        this.attempts = 0
        this.notify(owner, undefined, true)
      } else {
        this.notify(owner)
        this.schedule(error)
      }
    } finally {
      this.flight = false
      if (!this.current(owner, epoch)) this.retry()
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
