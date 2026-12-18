import { encodeControl, type Control } from './controlProtocol'

const START_READY_TIMEOUT_MS = 10_000
const COUNTDOWN_LEAD_MS = 4000
// Reserve time before GO to tear down a countdown if a guest cannot confirm.
const COUNTDOWN_MARGIN_MS = 1000
const START_TIMEOUT = 'Could not synchronize the race start in time. Rejoin the room and try again.'

interface CountdownPorts {
  now(): number
  send(ids: string[], bytes: Uint8Array): Promise<void>
  begin(startsAt: number): void
  record(event: string, details: Record<string, unknown>): void
  errorKind(error: unknown): string
  fail(message: string, source: string, error?: unknown): void
}

interface CountdownBarrier {
  readonly round: number
  readonly deadline: number
}

interface HostBarrier extends CountdownBarrier {
  readonly peers: readonly string[]
  readonly pending: Set<string>
  readonly startsAt: number | null
}

/** Owns the round-scoped start negotiation and its delivery deadlines. */
export class NearbyCountdown {
  private host: HostBarrier | null = null
  private guest: CountdownBarrier | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly ports: CountdownPorts) {}

  propose(ids: readonly string[], round: number): void {
    if (this.host || !ids.length) return
    const barrier = { round, peers: ids, pending: new Set(ids), startsAt: null,
      deadline: this.ports.now() + START_READY_TIMEOUT_MS }
    this.host = barrier
    this.arm(barrier.deadline)
    for (const id of ids) void this.send(id, { type: 'start', round }, barrier)
  }

  receiveFromGuest(id: string, message: Control): void {
    const barrier = this.host
    if (!barrier?.pending.has(id)) return
    const { round, startsAt, deadline, pending } = barrier
    const matches = startsAt === null ? message.type === 'start-ready' :
      message.type === 'start-ack' && message.hostStartsAt === startsAt
    if (!matches) return
    if (this.ports.now() >= deadline) {
      this.timeout()
      return
    }
    pending.delete(id)
    if (pending.size) return
    if (startsAt === null) this.commit(round, barrier.peers)
    else {
      this.reset()
      this.ports.begin(startsAt)
    }
  }

  receiveFromHost(id: string, message: Control, offsetMs: number): void {
    if (message.type === 'start') {
      if (this.guest) return
      const { round } = message
      const barrier = { round, deadline: this.ports.now() + START_READY_TIMEOUT_MS }
      this.guest = barrier
      this.arm(barrier.deadline)
      void this.send(id, { type: 'start-ready', round }, barrier)
    } else if (message.type === 'start-commit' && this.guest) {
      this.acceptCommit(id, message.hostStartsAt, offsetMs)
    }
  }

  reset(): void {
    clearTimeout(this.timer)
    this.host = null
    this.guest = null
  }

  private commit(round: number, peers: readonly string[]): void {
    const startsAt = this.ports.now() + COUNTDOWN_LEAD_MS
    const barrier = { round, peers, startsAt, deadline: startsAt - COUNTDOWN_MARGIN_MS,
      pending: new Set(peers) }
    this.host = barrier
    this.arm(barrier.deadline)
    for (const id of barrier.pending) {
      void this.send(id, { type: 'start-commit', round, hostStartsAt: startsAt }, barrier)
    }
  }

  private acceptCommit(id: string, hostStartsAt: number, offsetMs: number): void {
    const prepared = this.guest
    if (!prepared) return
    const startsAt = hostStartsAt - offsetMs
    const now = this.ports.now()
    const lead = startsAt - now
    if (now >= prepared.deadline || lead < COUNTDOWN_MARGIN_MS || lead > COUNTDOWN_LEAD_MS + COUNTDOWN_MARGIN_MS) {
      this.timeout()
      return
    }
    clearTimeout(this.timer)
    const barrier = { round: prepared.round, deadline: startsAt }
    this.guest = barrier
    void this.send(id, { type: 'start-ack', round: barrier.round, hostStartsAt }, barrier)
    this.ports.begin(startsAt)
  }

  private arm(deadline: number): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.timeout(), Math.max(0, deadline - this.ports.now()))
  }

  private timeout(): void {
    this.ports.fail(START_TIMEOUT, 'countdown_timeout')
  }

  private async send(id: string, message: Control, barrier: CountdownBarrier): Promise<void> {
    if (barrier !== this.host && barrier !== this.guest) return
    const kind = message.type
    this.ports.record('control', { kind, result: 'started', recipients: 1 })
    try {
      await this.ports.send([id], encodeControl(message))
      if (barrier === this.host || barrier === this.guest) {
        this.ports.record('control', { kind, result: 'succeeded', recipients: 1 })
      }
    } catch (error: unknown) {
      // An application acknowledgement supersedes a late native delivery result.
      const current = barrier === this.host && this.host.pending.has(id) || barrier === this.guest
      if (current && this.ports.now() < barrier.deadline) {
        this.ports.record('control', { kind, result: 'failed', error: this.ports.errorKind(error) })
        this.ports.fail('A player could not receive the race start. Rejoin the room and try again.', 'countdown_delivery', error)
      }
    }
  }
}
