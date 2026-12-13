import { MAX_PLAYERS, type Control } from './controlProtocol'
import type { NearbyOperation, NearbyOperationOutcome } from './nearbyOperationQueue'
import type { NearbyEvent, NearbyTransport, Phase, Purpose } from './nearbyRaceContracts'

/** No DNS, public addresses, loopback, multicast or metacharacters from untrusted input. */
export function validLanIp(ip: string): boolean {
  const fields = ip.split('.')
  if (fields.length !== 4 || fields.some(part => !/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255)) return false
  const [first, second] = fields.map(Number)
  if (first === undefined || second === undefined) return false
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) || (first === 169 && second === 254)
}

interface RoomConnectionPorts {
  transport: NearbyTransport
  phase(): Phase
  purpose(): Purpose
  role(): 'host' | 'guest' | null
  generation(): number
  setPhase(phase: Phase): void
  setError(error: string | null): void
  armTimeout(message: string): void
  clearTimeout(): void
  perform(operation: string, action: NearbyOperation, active: number): void
  record(event: string, details?: Record<string, unknown>): void
  errorKind(error: unknown): string
  changed(): void
  sendControl(ids: string[], message: Control): void
  sendShareToReadyPeer(id: string): void
  disconnected(id: string): void
  receive(id: string, bytes: Uint8Array<ArrayBuffer>): void
  peerFailure(): void
  fail(message: string): void
}

/** Owns discovered rooms, pending pairing, connection identity and assigned peer slots. */
export class NearbyRoomConnection {
  private room: string | null = null
  private hostId: string | null = null
  private readonly rooms = new Map<string, string>()
  private readonly pendingPairs = new Set<string>()
  private readonly guests = new Map<string, number>()

  constructor(private readonly ports: RoomConnectionPorts) {}

  private get phase() { return this.ports.phase() }
  private get purpose() { return this.ports.purpose() }
  private get role() { return this.ports.role() }
  get roomName() { return this.room }
  get host() { return this.hostId }
  get discoveredRooms(): ReadonlyMap<string, string> { return this.rooms }
  get pendingPeers(): ReadonlySet<string> { return this.pendingPairs }
  get connectedGuests(): ReadonlyMap<string, number> { return this.guests }

  createRoom(purpose: Purpose): string {
    const random = crypto.getRandomValues(new Uint16Array(1))[0] ?? 0
    const room = `${purpose === 'share' ? 'Track' : 'Room'} ${1000 + random % 9000}`
    this.room = room
    return room
  }

  endpoints(exclude?: string): string[] {
    return this.hostId ? [this.hostId] : [...this.guests.keys()].filter((id) => id !== exclude)
  }

  removePending(id: string): void { this.pendingPairs.delete(id) }
  clearHost(): void { this.hostId = null }
  removeGuest(id: string): number | undefined {
    const slot = this.guests.get(id)
    this.guests.delete(id)
    return slot
  }

  reset(): void {
    this.room = null
    this.hostId = null
    this.rooms.clear()
    this.pendingPairs.clear()
    this.guests.clear()
  }

  connect(id: string): void {
    const room = this.rooms.get(id)
    if (this.phase !== 'scanning' || !room) return
    this.hostId = id
    this.room = room
    this.ports.setPhase('connecting')
    this.ports.armTimeout('Could not connect to the nearby room.')
    this.ports.perform('connect', () => this.ports.transport.connect(id), this.ports.generation())
  }

  /** Direct local IPv4 fallback: UDP discovery can be filtered on phones and routers. */
  connectByIp(rawIp: string): void {
    if (this.phase !== 'scanning' || !this.ports.transport.connectDirect) return
    const ip = rawIp.trim()
    if (!validLanIp(ip)) {
      this.ports.setError('Enter a private LAN IPv4 address, e.g. 192.168.1.20.')
      this.ports.changed()
      return
    }
    this.hostId = ip
    this.room = `LAN ${ip}`
    this.ports.setError(null)
    this.ports.setPhase('connecting')
    this.ports.armTimeout('Could not connect to this LAN address. Check the host IP and firewall.')
    this.ports.perform('connect-direct', () => {
      if (!this.ports.transport.connectDirect) throw new Error('Direct LAN connection is unavailable.')
      return this.ports.transport.connectDirect(ip)
    }, this.ports.generation())
  }

  private onPairing(id: string): void {
    // Race rooms can host seven guests; track sharing retains the
    // original three-recipient limit instead of changing its contract.
    const guestLimit = this.purpose === 'share' ? 3 : MAX_PLAYERS - 1
    const incomingGuest = this.phase === 'hosting' &&
      !this.pendingPairs.has(id) && !this.guests.has(id) &&
      this.guests.size + this.pendingPairs.size < guestLimit
    const invitedHost = this.phase === 'connecting' && id === this.hostId
    if (incomingGuest || invitedHost) {
      this.pendingPairs.add(id)
      this.ports.record('pairing_auto_accept')
      this.ports.perform('respond', async (): Promise<NearbyOperationOutcome> => {
        // On LAN, a guest can disappear between the incoming pairing
        // event and the queued host acceptance command. This is a
        // per-peer failure, not a reason to close the host's entire room.
        if (this.role === 'host' && !this.pendingPairs.has(id)) {
          this.ports.record('pairing_peer_left', { stage: 'before_accept' })
          return 'skipped'
        }
        try {
          await this.ports.transport.respond(id, true)
        } catch (error: unknown) {
          if (this.role === 'host' && !this.pendingPairs.has(id)) {
            this.ports.record('pairing_peer_left', { stage: 'during_accept', error: this.ports.errorKind(error) })
            return 'failed'
          }
          throw error
        }
      }, this.ports.generation())
      this.ports.changed()
    } else {
      void this.ports.transport.respond(id, false).catch((error: unknown) => {
        this.ports.record('pairing_reject_failed', { error: this.ports.errorKind(error) })
      })
    }
  }

  private onConnected(id: string): void {
    if (!this.pendingPairs.delete(id)) return
    if (id === this.hostId) {
      this.ports.clearTimeout()
      this.ports.setPhase('waiting')
      if (this.purpose === 'share') this.ports.sendControl([id], { type: 'share-ready' })
    } else if (this.phase === 'hosting') {
      const slot = Array.from({ length: MAX_PLAYERS - 1 }, (_, index) => index + 1)
        .find(candidate => ![...this.guests.values()].includes(candidate))
      if (slot !== undefined) this.guests.set(id, slot)
      this.ports.sendShareToReadyPeer(id)
      this.ports.changed()
    }
  }

  onEvent(event: NearbyEvent): void {
    if (this.phase === 'idle') return
    if (event.type !== 'packet') this.ports.record('event', { event: event.type })
    switch (event.type) {
      case 'found':
        this.onFound(event)
        break
      case 'lost':
        if (this.rooms.delete(event.id)) this.ports.changed()
        break
      case 'pairing': this.onPairing(event.id); break
      case 'connected': this.onConnected(event.id); break
      case 'disconnected':
        if (event.reason) this.ports.record('native_disconnect', { reason: event.reason })
        this.ports.disconnected(event.id)
        break
      case 'packet': this.ports.receive(event.id, event.bytes); break
      case 'error':
        this.onError(event)
        break
    }
  }

  private onFound(event: Extract<NearbyEvent, { type: 'found' }>): void {
    if (this.phase === 'scanning' &&
        new RegExp(`^${this.purpose === 'share' ? 'Track' : 'Room'} \\d{4}$`).test(event.name) &&
        this.rooms.size < 32) {
      this.rooms.set(event.id, event.name)
      this.ports.changed()
    }
  }

  private onError(event: Extract<NearbyEvent, { type: 'error' }>): void {
    if (event.id && event.id !== this.hostId) {
      this.ports.peerFailure()
      this.pendingPairs.delete(event.id)
      this.ports.setError(event.message)
      this.ports.changed()
    } else this.ports.fail(event.message)
  }

}
