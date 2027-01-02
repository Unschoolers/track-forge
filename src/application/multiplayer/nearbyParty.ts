import { EventBus } from '@/application/eventBus'
import type { Vector2 } from '@/domain/model'
import { isPartyPaint } from '@/domain/party/paint'
import { initialParty, isPartyCoordinate, isPartyState, type PartySetup, type PartyState, type PartyTap } from '@/domain/party/rules'
import { MAX_CONTROL_SEQUENCE, type Control, type PartyControl } from './controlProtocol'

export const HORN_COOLDOWN_MS = 2000
const HORN_ARRIVAL_JITTER_MS = 150
const PAINT_PERIOD_MS = 125

type Paint = Extract<PartyControl, { type: 'party-paint' }>
type Horn = Extract<PartyControl, { type: 'horn' }>
type Tap = Extract<PartyControl, { type: 'party-tap' }>
interface PartyPorts {
  round(): number
  slot(): number
  host(): boolean
  active(slot: number): boolean
  now(): number
  send(message: PartyControl, exclude?: string): void
}

interface PaintStream {
  sent: number
  frame: Paint
  timer?: ReturnType<typeof setTimeout> | undefined
}

/** Round-scoped full snapshots. Horn and paint never enter physics, inventory or result data. */
export class NearbyParty {
  private readonly horns = new EventBus<number>()
  private readonly paint = new EventBus<Paint>()
  private readonly states = new EventBus<PartyState>()
  private readonly taps = new EventBus<PartyTap>()
  private readonly tapSequences = new Map<number, number>()
  private readonly hornHistory = new Map<number, { sequence: number; nextAt: number }>()
  private readonly streams = new Map<number, PaintStream>()
  private current: PartyState | undefined
  private stateSequence = 0

  constructor(private readonly ports: PartyPorts) {}

  get latest() { return this.current }
  get finished() { return this.current?.phase === 'finished' }
  begin(setup: PartySetup, slots: readonly number[]) { this.current = initialParty(setup, slots) }
  onHorn(listener: (slot: number) => void) { return this.horns.subscribe(listener) }
  onPaint(listener: (slot: number, data: string) => void) {
    return this.paint.subscribe(({ slot, data }) => listener(slot, data))
  }
  onState(listener: (state: PartyState) => void) { return this.states.subscribe(listener) }
  onTap(listener: (tap: PartyTap) => void) { return this.taps.subscribe(listener) }

  sendHorn(): boolean {
    const slot = this.ports.slot()
    const sequence = (this.hornHistory.get(slot)?.sequence ?? 0) + 1
    if (!this.ports.active(slot) || this.finished || sequence > MAX_CONTROL_SEQUENCE) return false
    return this.acceptHorn({ type: 'horn', round: this.ports.round(), slot, sequence })
  }

  sendPaint(data: string): void {
    const slot = this.ports.slot()
    if (!this.canPaint(slot) || !isPartyPaint(data)) return
    const sequence = (this.streams.get(slot)?.frame.sequence ?? 0) + 1
    if (sequence > MAX_CONTROL_SEQUENCE) return
    this.acceptPaint({ type: 'party-paint', round: this.ports.round(), slot, sequence, data })
  }

  sendTap(target: number, point: Vector2): boolean {
    const slot = this.ports.slot()
    if (!this.canTap(slot, target, point)) return false
    const tap: PartyTap = { slot, target, x: point.x, y: point.y }
    if (this.ports.host()) {
      this.taps.publish(tap)
      return true
    }
    const sequence = (this.tapSequences.get(slot) ?? 0) + 1
    if (sequence > MAX_CONTROL_SEQUENCE) return false
    this.tapSequences.set(slot, sequence)
    this.ports.send({ type: 'party-tap', round: this.ports.round(), sequence, ...tap })
    return true
  }

  sendState(state: PartyState): void {
    if (!this.ports.host() || !this.ports.active(0) || this.finished || state.mode !== this.current?.mode) return
    if (!isPartyState(state) || this.stateSequence >= MAX_CONTROL_SEQUENCE) return
    this.current = state
    this.ports.send({ type: 'party-state', round: this.ports.round(), slot: 0, sequence: ++this.stateSequence, state })
  }

  receive(message: Control, id: string, fromHost: boolean, guestSlot: number | undefined): boolean {
    if (message.type !== 'horn' && message.type !== 'party-paint' && message.type !== 'party-state' &&
        message.type !== 'party-tap') return false
    this.accept(message, id, fromHost, guestSlot)
    return true
  }

  private accept(message: PartyControl, id: string, fromHost: boolean, guestSlot: number | undefined) {
    if (!this.acceptsSender(message, fromHost, guestSlot)) return
    if (message.type === 'party-tap') {
      if (this.ports.host() && !fromHost) this.acceptTap(message)
    } else if (message.type === 'party-state') {
      if (fromHost && message.sequence > this.stateSequence) this.acceptState(message.state, message.sequence)
    } else if (message.type === 'horn') this.acceptHorn(message, id)
    else if (this.canPaint(message.slot)) this.acceptPaint(message, id)
  }

  private acceptsSender(message: PartyControl, fromHost: boolean, guestSlot: number | undefined): boolean {
    return !this.finished && message.round === this.ports.round() && message.slot !== this.ports.slot() &&
      this.ports.active(message.slot) && (fromHost || guestSlot === message.slot)
  }

  private canTap(slot: number, target: number, point: Vector2): boolean {
    const state = this.current
    return state?.mode === 'hide' && state.phase === 'hunt' && this.ports.active(slot) && this.ports.active(target) &&
      state.seekers.includes(slot) && state.slots.includes(target) && !state.seekers.includes(target) &&
      isPartyCoordinate(point.x) && isPartyCoordinate(point.y)
  }

  private acceptTap(message: Tap): void {
    const { slot, target, x, y, sequence } = message
    if (sequence <= (this.tapSequences.get(slot) ?? 0) || !this.canTap(slot, target, message)) return
    this.tapSequences.set(slot, sequence)
    this.taps.publish({ slot, target, x, y })
  }

  private acceptState(state: PartyState, sequence: number) {
    const previous = this.current
    // A timed-out guest remains connected as a spectator until results or rematch.
    if (!previous || state.mode !== previous.mode || !state.slots.includes(0)) return
    if (!state.slots.every(slot => previous.slots.includes(slot))) return
    if (previous.phase === 'hunt' && state.phase === 'hiding') return
    this.stateSequence = sequence
    this.current = state
    this.states.publish(state)
  }

  private acceptHorn(message: Horn, origin?: string): boolean {
    if (this.current && !this.current.slots.includes(message.slot)) return false
    const now = this.ports.now()
    const last = this.hornHistory.get(message.slot)
    const jitter = origin === undefined ? 0 : HORN_ARRIVAL_JITTER_MS
    if (last && (message.sequence <= last.sequence || now + jitter < last.nextAt)) return false
    // An early arrival can play now, but cannot bring the next deadline forward.
    const nextAt = Math.max(now, last?.nextAt ?? now) + HORN_COOLDOWN_MS
    this.hornHistory.set(message.slot, { sequence: message.sequence, nextAt })
    if (!origin || this.ports.host()) this.ports.send(message, origin)
    this.horns.publish(message.slot)
    return true
  }

  private canPaint(slot: number): boolean {
    const state = this.current
    return this.ports.active(slot) && state?.mode === 'hide' && !this.finished &&
      state.slots.includes(slot) && !state.seekers.includes(slot)
  }

  /** Keep only the newest trailing snapshot for each slot. A missed intermediate frame needs no replay. */
  private acceptPaint(message: Paint, origin?: string): void {
    const previous = this.streams.get(message.slot)
    if (previous && message.sequence <= previous.frame.sequence) return
    const stream: PaintStream = previous ?? { sent: -Infinity, frame: message }
    stream.frame = message
    this.streams.set(message.slot, stream)
    if (stream.timer !== undefined) return
    const delay = stream.sent + PAINT_PERIOD_MS - this.ports.now()
    if (delay <= 0) this.flush(stream, origin)
    else stream.timer = setTimeout(() => this.flush(stream, origin), delay)
  }

  private flush(stream: PaintStream, origin?: string): void {
    stream.timer = undefined
    if (!this.canPaint(stream.frame.slot)) return
    stream.sent = this.ports.now()
    if (!origin || this.ports.host()) this.ports.send(stream.frame, origin)
    this.paint.publish(stream.frame)
  }

  reset() {
    for (const stream of this.streams.values()) clearTimeout(stream.timer)
    this.streams.clear()
    this.hornHistory.clear()
    this.tapSequences.clear()
    this.current = undefined
    this.stateSequence = 0
  }

  destroy() {
    this.reset()
    this.states.clear()
    this.paint.clear()
    this.horns.clear()
    this.taps.clear()
  }
}
