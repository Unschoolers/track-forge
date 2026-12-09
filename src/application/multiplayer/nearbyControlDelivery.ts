import { encodeControl, type Control } from './controlProtocol'
import { LobbyDeliveryTimeoutError, withLobbyDeliveryDeadline } from './nearbyLobbyDelivery'
import type { NearbyResultDelivery } from './nearbyResultDelivery'
import type { NearbyTransport } from './nearbyRaceContracts'

interface ControlDeliveryPorts {
  transport: Pick<NearbyTransport, 'send'>
  resultDelivery: NearbyResultDelivery
  generation(): number
  obsoleteReady(round: number | undefined, choice: number): boolean
  record(event: string, details: Record<string, unknown>): void
  errorKind(error: unknown): string
  fail(message: string, source?: string, error?: unknown): void
}

/** Sends reliable control messages, retaining existing generation and lobby-choice guards. */
export class NearbyControlDelivery {
  private reactionGeneration = -1
  private readonly reactionInFlight = new Set<string>()

  constructor(private readonly ports: ControlDeliveryPorts) {}

  send(ids: string[], message: Control): void {
    if (!ids.length) return
    if (message.type === 'reaction') {
      this.sendReaction(ids, message)
      return
    }
    if (message.type === 'finish' || message.type === 'left') {
      for (const id of ids) this.ports.resultDelivery.deliver(id, message, 0)
      return
    }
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
  /** Cosmetic traffic never queues behind a stalled peer or delays a rematch. */
  private sendReaction(ids: string[], message: Extract<Control, { type: 'reaction' }>): void {
    const generation = this.ports.generation()
    if (generation !== this.reactionGeneration) {
      this.reactionGeneration = generation
      this.reactionInFlight.clear()
    }
    const bytes = encodeControl(message)
    for (const id of ids) {
      if (this.reactionInFlight.has(id)) {
        this.ports.record('control', { kind: 'reaction', result: 'busy' })
        continue
      }
      this.reactionInFlight.add(id)
      void Promise.resolve().then(() => {
        if (this.ports.generation() === generation) return this.ports.transport.send([id], bytes)
      }).then(() => {
        if (this.ports.generation() === generation) this.ports.record('control', { kind: 'reaction', result: 'succeeded' })
      }).catch((error: unknown) => {
        if (this.ports.generation() === generation) this.ports.record('control', {
          kind: 'reaction', result: 'failed', error: this.ports.errorKind(error),
        })
      }).finally(() => {
        if (this.reactionGeneration === generation) this.reactionInFlight.delete(id)
      })
    }
  }
}
