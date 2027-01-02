import type { PendingRankedProof, RankedProofStore } from '@/application/ports/rankedProofStore'
import type { ReplayControl } from '@/domain/race/replayContract'
import type { CloudProgressPort } from './cloudProgressWire'
import { CloudHttpError } from './cloudHttp'
import { RankedProofFailure } from './rankedProofFailure'
import { rankedFailureMessage, rankedRetryDelay, retryableSubmission } from './rankedProofRetry'
import type { RankedRaceReceipt, RankedRaceTicket } from './rankedRaceTransport'

export interface RankedRecovery {
  readonly store: RankedProofStore
  readonly online: () => boolean
}

export type DeliveryStatus =
  | { readonly kind: 'saving' | 'submitting' | 'queued' }
  | { readonly kind: 'verified'; readonly receipt: RankedRaceReceipt }
  | { readonly kind: 'failed'; readonly message: string; readonly retryable: boolean; readonly saved?: boolean }

type Account = Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'rehearsalKey' | 'submitRankedRace' | 'submitOwnedGhostRace'>
type Notify = (ticket: RankedRaceTicket, status: DeliveryStatus) => void
interface Job {
  readonly ticket: RankedRaceTicket
  readonly proof: PendingRankedProof
  readonly controller: AbortController
  readonly store?: RankedProofStore
  timer?: ReturnType<typeof setTimeout>
  retries: number
}

/** Once a player chooses Submit, navigation can detach the results view but
 * must not cancel delivery. Only this account can resume its exact proof. */
export class RankedProofDelivery {
  private readonly jobs = new Map<string, Job>()
  private stopped = false
  private restoring = false

  constructor(private readonly cloud: Account, private readonly notify: Notify, private readonly recovery?: RankedRecovery) {}

  async submit(ticket: RankedRaceTicket, controls: readonly ReplayControl[]): Promise<void> {
    const proof: PendingRankedProof = { owner: ticket.owner, scope: ticket.scope ?? 'public', session: ticket.session, controls }
    const job = this.start(ticket, proof)
    if (!job) return
    if (job.store) {
      this.notify(ticket, { kind: 'saving' })
      try { await job.store.save(proof) }
      catch {
        this.finish(job, { kind: 'failed', retryable: true, message: 'Could not save this replay. Keep this screen open and retry.' })
        return
      }
    }
    await this.send(job)
  }

  resume(): void {
    for (const job of this.jobs.values()) {
      if (!this.current(job)) this.release(job)
    }
    const owner = this.cloud.snapshot()?.userId
    const epoch = this.cloud.accountEpoch?.()
    if (!this.recovery || !owner || epoch === undefined || this.restoring || !this.available()) return
    this.restoring = true
    void this.restore(this.recovery.store, owner, epoch).finally(() => {
      this.restoring = false
      if (!this.stopped && !this.sameOwner(owner, epoch)) this.resume()
    })
  }

  destroy(): void {
    this.stopped = true
    for (const job of this.jobs.values()) this.release(job)
  }

  private async restore(store: RankedProofStore, owner: string, epoch: number): Promise<void> {
    // An in-flight send can finish while this IndexedDB snapshot is being read.
    const inFlight = new Set(this.jobs.keys())
    try {
      const proofs = await store.list(owner)
      for (const proof of proofs) {
        if (!this.sameOwner(owner, epoch) || !this.available()) return
        if (proof.owner !== owner || inFlight.has(proof.session.sessionId)) continue
        const ticket = { owner, session: proof.session, accountEpoch: epoch, ...(proof.scope === 'owned' ? { scope: proof.scope } : {}) }
        const job = this.start(ticket, proof)
        if (job) await this.send(job)
      }
    } catch {
      console.warn('Could not recover pending race verifications on this device.')
    }
  }

  private available(): boolean {
    return !this.stopped && !this.cloud.rehearsalKey?.() && (this.recovery?.online() ?? true)
  }

  private sameOwner(owner: string, epoch: number): boolean {
    return this.cloud.snapshot()?.userId === owner && this.cloud.accountEpoch?.() === epoch
  }

  private start(ticket: RankedRaceTicket, proof: PendingRankedProof): Job | undefined {
    if (this.stopped || this.jobs.has(ticket.session.sessionId) || !this.sameOwner(ticket.owner, ticket.accountEpoch)) return undefined
    const store = this.cloud.rehearsalKey?.() ? undefined : this.recovery?.store
    const job = { ticket, proof, ...(store ? { store } : {}), controller: new AbortController(), retries: 0 }
    this.jobs.set(ticket.session.sessionId, job)
    return job
  }

  private current(job: Job): boolean {
    return !this.stopped && !job.controller.signal.aborted && this.sameOwner(job.ticket.owner, job.ticket.accountEpoch)
  }

  private async send(job: Job): Promise<void> {
    if (!this.current(job)) { this.release(job); return }
    if (job.store && !this.available()) {
      this.finish(job, { kind: 'queued' })
      return
    }
    const { ticket, proof } = job
    const submit = proof.scope === 'owned' ? this.cloud.submitOwnedGhostRace : this.cloud.submitRankedRace
    this.notify(ticket, { kind: 'submitting' })
    try {
      if (!submit) throw new Error('Race verification is unavailable.')
      const receipt = await submit.call(this.cloud, ticket, proof.controls, job.controller.signal)
      await this.acknowledge(job)
      this.finish(job, { kind: 'verified', receipt })
    } catch (error) {
      await this.failed(job, error)
    }
  }

  private async failed(job: Job, error: unknown): Promise<void> {
    if (!this.current(job)) { this.release(job); return }
    const delay = job.store ? rankedRetryDelay(error, job.retries) : undefined
    if (delay !== undefined) {
      job.retries++
      job.timer = setTimeout(() => { void this.send(job) }, delay)
      this.notify(job.ticket, { kind: 'queued' })
      return
    }
    const terminal = error instanceof CloudHttpError && error.cause instanceof RankedProofFailure && !error.cause.retryable
    if (terminal) await this.acknowledge(job)
    this.finish(job, { kind: 'failed', message: rankedFailureMessage(error), retryable: retryableSubmission(error),
      ...(job.store && !terminal ? { saved: true } : {}) })
  }

  private async acknowledge(job: Job): Promise<void> {
    try { await job.store?.remove(job.proof) }
    catch {
      // A lost cleanup can only replay the identical ticket. The server returns its original receipt.
      console.warn('Could not clear a completed race verification on this device.')
    }
  }

  private finish(job: Job, status: DeliveryStatus): void {
    const current = this.current(job)
    this.release(job)
    if (current) this.notify(job.ticket, status)
  }

  private release(job: Job): void {
    if (this.jobs.get(job.ticket.session.sessionId) !== job) return
    this.jobs.delete(job.ticket.session.sessionId)
    if (job.timer) clearTimeout(job.timer)
    job.controller.abort()
  }
}
