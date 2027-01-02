import { encodeControl, nearbyProtocol } from './controlProtocol'
import { packTrack } from './trackTransfer'
import type { Course, NearbyTransport } from './nearbyRaceContracts'

// Network operations have a finite deadline; human car selection does not.
export const LOBBY_DELIVERY_TIMEOUT_MS = 10_000

export class LobbyDeliveryTimeoutError extends Error {
  constructor() { super('Lobby delivery timed out.') }
}

export async function withLobbyDeliveryDeadline(operation: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new LobbyDeliveryTimeoutError()), LOBBY_DELIVERY_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function nearbyErrorKind(error: unknown): string {
  // Arbitrary exception text can contain endpoint IDs, room names or track data.
  if (error instanceof LobbyDeliveryTimeoutError) return 'lobby_delivery_timeout'
  return error instanceof Error ? 'Error' : 'unknown'
}

interface LobbyDeliveryPorts {
  transport: Pick<NearbyTransport, 'send' | 'lock'>
  guests: ReadonlyMap<string, number>
  currentLobby(active: number, round: number): boolean
  round(): number
  cupMetadata(): { cupIndex: number; cupTotal: number } | Record<string, never>
  record(event: string, details: Record<string, unknown>): void
  errorKind(error: unknown): string
  subscribe(listener: () => void): () => void
  completeTransfer(): void
}

/** Reliable lobby and track transfer, bounded by the active room generation. */
export class NearbyLobbyDelivery {
  constructor(private readonly ports: LobbyDeliveryPorts) {}

  /** Native send rejection can precede its disconnect callback. Allow that
   * callback to settle before classifying a failed delivery as a live-peer error.
   * Never drop a still-connected peer's control or track packet silently.
   */
  async deliverLobbyPeer(
    id: string, bytes: Uint8Array, active: number, round: number, kind: 'roster' | 'prepare' | 'track',
  ): Promise<void> {
    if (!this.ports.currentLobby(active, round) || !this.ports.guests.has(id)) return
    try {
      await withLobbyDeliveryDeadline(this.ports.transport.send([id], bytes))
    } catch (error: unknown) {
      this.ports.record('lobby_delivery_failed', { kind, error: this.ports.errorKind(error) })
      if (!this.ports.currentLobby(active, round) || !this.ports.guests.has(id)) return
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); unsubscribe(); resolve() }
        const unsubscribe = this.ports.subscribe(() => {
          if (!this.ports.currentLobby(active, round) || !this.ports.guests.has(id)) finish()
        })
        const timer = setTimeout(finish, 500)
      })
      if (!this.ports.currentLobby(active, round) || !this.ports.guests.has(id)) {
        this.ports.record('lobby_delivery_obsolete', { kind })
        return
      }
      throw error
    }
  }

  async prepareGuests(course: Course, active: number, lock: boolean): Promise<void> {
    const round = this.ports.round()
    if (lock) {
      this.ports.record('transfer', { stage: 'lock' })
      await withLobbyDeliveryDeadline(this.ports.transport.lock())
    }
    if (!this.ports.currentLobby(active, round)) return
    const chunks = course.party ? [] : await packTrack(course.track)
    if (!this.ports.currentLobby(active, round)) return
    this.ports.record('transfer', { stage: 'packed', chunks: chunks.length, bytes: chunks.reduce((sum, chunk) => sum + chunk.length, 0), recipients: this.ports.guests.size })
    await Promise.all([...this.ports.guests].map(([id, slot]) =>
      this.deliverLobbyPeer(id, encodeControl({ type: 'prepare', slot, laps: course.laps, lighting: course.lighting, weather: course.weather ?? 'clear', ...(course.hostCar ? { hostCar: course.hostCar } : {}), round,
        protocolVersion: nearbyProtocol(!!course.track.drift, course.party),
        ...(course.party ? { party: course.party } : {}),
        ...this.ports.cupMetadata() }), active, round, 'prepare')))
    for (const chunk of chunks) {
      if (!this.ports.currentLobby(active, round)) return
      // Membership is live; each peer's reliable delivery has its own outcome.
      await Promise.all([...this.ports.guests.keys()].map(id => this.deliverLobbyPeer(id, chunk, active, round, 'track')))
    }
    if (!this.ports.currentLobby(active, round)) return
    this.ports.record('transfer', { stage: 'sent', chunks: chunks.length, recipients: this.ports.guests.size })
    this.ports.completeTransfer()
  }
}
