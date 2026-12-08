import { encodeControl, type Control } from './controlProtocol'

export const RESULT_DELIVERY_ERROR = 'Race result delivery failed. Reconnect before starting another round.'
const RESULT_DELIVERY_TIMEOUT_MS = 1500
const RESULT_DELIVERY_BACKOFF_MS = [250, 500] as const

interface ResultDeliveryTask {
  readonly id: number
  readonly generation: number
  readonly round: number
  readonly type: 'finish' | 'left'
  readonly slot: number
  readonly peer: string
  readonly message: Extract<Control, { type: 'finish' | 'left' }>
  attempt: number
  deadlineCancel: (() => void) | null
  backoffTimer: ReturnType<typeof setTimeout> | null
}

interface ResultDeliveryPorts {
  generation(): number
  round(): number
  isRacing(): boolean
  isConnected(peer: string): boolean
  send(ids: string[], bytes: Uint8Array): Promise<void>
  record(event: string, details: Record<string, unknown>): void
  errorKind(error: unknown): string
  changed(): void
  failed(): void
}

/** Owns reliable terminal race messages, retry deadlines and per-peer cancellation. */
export class NearbyResultDelivery {
  private readonly resultDeliveries = new Map<number, ResultDeliveryTask>()
  private nextResultDeliveryId = 0
  private readonly failedResultPeers = new Set<string>()

  constructor(private readonly ports: ResultDeliveryPorts) {}

  blocksRematch(round: number): boolean {
    return this.failedResultPeers.size > 0 || [...this.resultDeliveries.values()].some(task => task.round === round)
  }

  reset(): void {
    this.cancel()
    this.failedResultPeers.clear()
  }

  disconnect(peer: string): boolean {
    this.cancel(peer)
    this.failedResultPeers.delete(peer)
    return this.failedResultPeers.size === 0
  }

  deliver(id: string, message: Extract<Control, { type: 'finish' | 'left' }>, attempt: number): void {
    const task: ResultDeliveryTask = {
      id: ++this.nextResultDeliveryId, generation: this.ports.generation(), round: message.round ?? this.ports.round(), type: message.type,
      slot: message.slot, peer: id, message, attempt, deadlineCancel: null, backoffTimer: null,
    }
    this.resultDeliveries.set(task.id, task)
    this.attemptResultDelivery(task)
  }

  private attemptResultDelivery(task: ResultDeliveryTask): void {
    const stillRelevant = () => this.resultDeliveries.get(task.id) === task && this.ports.generation() === task.generation &&
      this.ports.round() === task.round && this.ports.isRacing() &&
      this.ports.isConnected(task.peer)
    if (!stillRelevant()) { this.cancelResultDelivery(task); return }
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined
    let cancelDeadline = () => {}
    const deadline = new Promise<void>((resolve, reject) => {
      deadlineTimer = setTimeout(() => reject(new Error('Nearby result delivery timed out.')), RESULT_DELIVERY_TIMEOUT_MS)
      cancelDeadline = () => { clearTimeout(deadlineTimer); deadlineTimer = undefined; resolve() }
    })
    task.deadlineCancel = cancelDeadline
    const send = Promise.resolve().then(() => {
      if (stillRelevant()) return this.ports.send([task.peer], encodeControl(task.message))
    })
    void Promise.race([send, deadline])
      .then(() => {
        cancelDeadline()
        if (!stillRelevant()) return
        this.resultDeliveries.delete(task.id)
        this.ports.record('result_delivery', { kind: task.type, result: 'succeeded', attempt: task.attempt + 1 })
        this.ports.changed()
      }).catch((error: unknown) => {
        cancelDeadline()
        if (!stillRelevant()) return
        task.deadlineCancel = null
        this.ports.record('result_delivery', { kind: task.type, result: 'failed', attempt: task.attempt + 1, error: this.ports.errorKind(error) })
        const delay = RESULT_DELIVERY_BACKOFF_MS[task.attempt]
        if (delay !== undefined) {
          task.attempt++
          task.backoffTimer = setTimeout(() => {
            task.backoffTimer = null
            this.attemptResultDelivery(task)
          }, delay)
          return
        }
        this.resultDeliveries.delete(task.id)
        this.failedResultPeers.add(task.peer)
        this.ports.failed()
        this.ports.changed()
      })
  }

  private cancelResultDelivery(task: ResultDeliveryTask): void {
    if (this.resultDeliveries.get(task.id) !== task) return
    this.resultDeliveries.delete(task.id)
    task.deadlineCancel?.()
    task.deadlineCancel = null
    if (task.backoffTimer !== null) clearTimeout(task.backoffTimer)
    task.backoffTimer = null
  }

  cancel(peer?: string): void {
    for (const task of this.resultDeliveries.values()) if (!peer || task.peer === peer) this.cancelResultDelivery(task)
  }
}
