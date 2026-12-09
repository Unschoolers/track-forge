import { EventBus } from '@/application/eventBus'
import { isRaceReaction, type RaceReaction } from '@/domain/progression/trackChallenge'
import type { Control } from './controlProtocol'
import type { Phase } from './nearbyRaceContracts'

export const REACTION_COOLDOWN_MS = 2000
export const REACTION_VISIBLE_MS = 3000
export type NearbyReaction = Extract<Control, { type: 'reaction' }>
export interface ReceivedReaction extends NearbyReaction { readonly receivedAt: number }

interface ReactionPorts {
  state(): { phase: Phase; round: number; slot: number; role: 'host' | 'guest' | null }
  finished(slot: number): boolean
  endpoints(): string[]
  now(): number
  send(ids: string[], message: NearbyReaction): void
}

/** Ephemeral, host-authoritative reactions; no effect on race results or rematches. */
export class NearbyReactions {
  private readonly events = new EventBus<ReceivedReaction>()
  private readonly latest = new Map<number, ReceivedReaction>()
  private sequence = 0
  private lastSent = -Infinity

  constructor(private readonly ports: ReactionPorts) {}

  subscribe(listener: (reaction: ReceivedReaction) => void) { return this.events.subscribe(listener) }

  recent(): ReceivedReaction[] {
    const now = this.ports.now()
    return [...this.latest.values()].filter(event => now - event.receivedAt < REACTION_VISIBLE_MS)
      .sort((a, b) => a.receivedAt - b.receivedAt)
  }

  cooldownRemaining(): number {
    return Math.max(0, REACTION_COOLDOWN_MS - (this.ports.now() - this.lastSent))
  }

  canSend(): boolean {
    const { phase, slot, role } = this.ports.state()
    return phase === 'racing' && role !== null && this.ports.finished(slot) &&
      this.sequence < 65_535 && this.ports.endpoints().length > 0 && this.cooldownRemaining() === 0
  }

  send(reaction: RaceReaction): boolean {
    if (!isRaceReaction(reaction) || !this.canSend()) return false
    const { slot, round, role } = this.ports.state()
    this.lastSent = this.ports.now()
    const message: NearbyReaction = { type: 'reaction', slot, round, sequence: ++this.sequence, reaction }
    if (role === 'host') this.accept(message)
    else this.ports.send(this.ports.endpoints(), message)
    return true
  }

  receive(message: NearbyReaction, fromHost: boolean, guestSlot: number | undefined): void {
    const { phase, round, role } = this.ports.state()
    if (phase !== 'racing' || message.round !== round) return
    if (role === 'host') {
      if (guestSlot !== message.slot || !this.ports.finished(message.slot)) return
      const previous = this.latest.get(message.slot)
      if (previous && this.ports.now() - previous.receivedAt < REACTION_COOLDOWN_MS) return
      this.accept(message)
    } else if (role === 'guest' && fromHost) this.accept(message)
  }

  private accept(message: NearbyReaction): void {
    const previous = this.latest.get(message.slot)
    if (previous && previous.sequence >= message.sequence) return
    const event = { ...message, receivedAt: this.ports.now() }
    this.latest.set(message.slot, event)
    if (this.ports.state().role === 'host') this.ports.send(this.ports.endpoints(), message)
    this.events.publish(event)
  }

  reset(): void {
    this.latest.clear()
    this.sequence = 0
    this.lastSent = -Infinity
  }
}
