import { encodeControl, type Control, type PartyControl } from './controlProtocol'
import { LobbyDeliveryTimeoutError, withLobbyDeliveryDeadline } from './nearbyLobbyDelivery'
import type { NearbyResultDelivery } from './nearbyResultDelivery'
import type { NearbyTransport } from './nearbyRaceContracts'

interface ControlDeliveryPorts {
  transport: Pick<NearbyTransport, 'send'>
  resultDelivery: NearbyResultDelivery
  generation(): number
  reactionRound(): number | undefined
  obsoleteReady(round: number | undefined, choice: number): boolean
  record(event: string, details: Record<string, unknown>): void
  errorKind(error: unknown): string
  fail(message: string, source?: string, error?: unknown): void
}

type LiveControl = Extract<Control, { type: 'reaction' }> | PartyControl

const PARTY_SEND_TIMEOUT_MS = 500

// A missed frame is superseded by the next one. One blocked native send must
// not stall the same peer's clock or cues for the rest of the match.
async function waitForPartySend(operation: Promise<void>, cancellations: Set<() => void>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel = () => {}
  const deadline = new Promise<void>((resolve, reject) => {
    cancel = resolve
    cancellations.add(cancel)
    timer = setTimeout(() => reject(new Error('Party send timed out.')), PARTY_SEND_TIMEOUT_MS)
  })
  try {
    await Promise.race([operation, deadline])
  } finally {
    cancellations.delete(cancel)
    clearTimeout(timer)
  }
}

function liveKey(message: LiveControl) {
  return message.type === 'party-tap' ? `${message.type}:${message.slot}:${message.target}` : `${message.type}:${message.slot}`
}

/** Sends reliable control messages, retaining existing generation and lobby-choice guards. */
export class NearbyControlDelivery {
  private partySends: Set<() => void> | undefined
  private liveGeneration = -1
  private readonly liveQueues = new Map<string, Map<string, LiveControl>>()

  constructor(private readonly ports: ControlDeliveryPorts) {}

  setPartyActive(active: boolean) {
    if (this.partySends) {
      this.liveQueues.clear()
      for (const cancel of this.partySends) cancel()
    }
    this.partySends = active ? new Set() : undefined
  }

  send(ids: string[], message: Control): void {
    if (!ids.length) return
    if (message.type === 'finish' || message.type === 'left' || (message.type === 'party-state' && message.state.phase === 'finished')) {
      for (const id of ids) this.ports.resultDelivery.deliver(id, message, 0)
      return
    }
    if (message.type === 'reaction' || message.type === 'horn' || message.type === 'party-state' ||
        message.type === 'party-paint' || message.type === 'party-tap') {
      this.sendLive(ids, message)
      return
    }
    this.sendReliable(ids, message)
  }

  private sendReliable(ids: string[], message: Control) {
    const active = this.ports.generation()
    this.ports.record('control', { kind: message.type, result: 'started', recipients: ids.length })
    const delivery = this.ports.transport.send(ids, encodeControl(message))
    const bounded = message.type === 'ready' ? withLobbyDeliveryDeadline(delivery) : delivery
    void bounded.then(() => {
      if (active === this.ports.generation()) this.ports.record('control', { kind: message.type, result: 'succeeded', recipients: ids.length })
    }).catch((error: unknown) => {
      this.ports.record('control', { kind: message.type, result: 'failed', error: this.ports.errorKind(error) })
      if (active !== this.ports.generation()) return
      // Each clock exchange has a guest-side deadline. A failed send consumes
      // that attempt and the guest can continue with the remaining probes.
      if (message.type === 'clock-probe' || message.type === 'clock-reply') return
      if (message.type === 'ready' && message.choice !== undefined &&
          this.ports.obsoleteReady(message.round, message.choice)) {
        // A newer choice has its own reliable delivery result; a host acknowledgement
        // or a committed lineup is stronger evidence than a late native send failure.
        this.ports.record('lobby_choice_delivery_obsolete', { round: message.round, choice: message.choice })
        return
      }
      if (error instanceof LobbyDeliveryTimeoutError) {
        this.ports.fail('Lobby synchronization timed out. Rejoin the room.', 'lobby_choice', error)
      } else this.ports.fail('A nearby race message could not be sent.')
    })
  }
  /** Each peer drains independently; retain only the newest pending event for each key. */
  private sendLive(ids: string[], message: LiveControl): void {
    const generation = this.ports.generation()
    if (generation !== this.liveGeneration) {
      this.liveGeneration = generation
      this.liveQueues.clear()
    }
    for (const id of ids) {
      const queue = this.liveQueues.get(id)
      if (queue) {
        const key = liveKey(message)
        // Preserve tap sequence order across targets when replacing a pending tap.
        if (message.type === 'party-tap') queue.delete(key)
        queue.set(key, message)
        this.ports.record('control', { kind: message.type, result: 'queued' })
        continue
      }
      const pending = new Map<string, LiveControl>()
      this.liveQueues.set(id, pending)
      void this.drainLive(id, message, pending, generation)
    }
  }

  private async drainLive(
    id: string, first: LiveControl, pending: Map<string, LiveControl>, generation: number,
  ): Promise<void> {
    // Defer native sends, retaining the existing room-generation cancellation boundary.
    await Promise.resolve()
    let next: LiveControl | undefined = first
    while (next && generation === this.ports.generation() && this.liveQueues.get(id) === pending) {
      if (next.round === this.ports.reactionRound()) await this.deliverLive(id, next, generation)
      next = pending.values().next().value
      if (next) pending.delete(liveKey(next))
    }
    if (this.liveQueues.get(id) === pending) this.liveQueues.delete(id)
  }

  private async deliverLive(id: string, message: LiveControl, generation: number): Promise<void> {
    try {
      const delivery = this.ports.transport.send([id], encodeControl(message))
      if (this.partySends) await waitForPartySend(delivery, this.partySends)
      else await delivery
      if (generation === this.ports.generation()) this.ports.record('control', { kind: message.type, result: 'succeeded' })
    } catch (error: unknown) {
      if (generation === this.ports.generation()) this.ports.record('control', {
        kind: message.type, result: 'failed', error: this.ports.errorKind(error),
      })
    }
  }
}
