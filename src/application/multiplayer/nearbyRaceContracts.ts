import type { PartySetup } from '@/domain/party/rules'
import type { CarId, LightingMode, Track } from '@/domain/model'
import type { WeatherId } from '@/domain/race/weather'

export type NearbyEvent =
  | { type: 'found'; id: string; name: string }
  | { type: 'lost' | 'connected'; id: string }
  | { type: 'disconnected'; id: string; reason?: string }
  | { type: 'pairing'; id: string }
  | { type: 'packet'; id: string; bytes: Uint8Array<ArrayBuffer> }
  | { type: 'error'; message: string; id?: string }

export interface NearbyTransport {
  subscribe(listener: (event: NearbyEvent) => void): () => void
  host(name: string): Promise<void>
  scan(): Promise<void>
  connect(id: string): Promise<void>
  /** LAN-only: connect directly to an RFC1918 host even when UDP discovery is blocked. */
  connectDirect?(ip: string): Promise<void>
  hostAddress?(): string | null
  respond(id: string, accepted: boolean): Promise<void>
  lock(): Promise<void>
  send(ids: string[], bytes: Uint8Array): Promise<void>
  stop(): Promise<void>
  diagnostics?(): Promise<Record<string, unknown>>
  deliveryQuality?(): Promise<Record<string, unknown>>
}

export interface Course {
  readonly party?: PartySetup
  readonly track: Track
  readonly laps: number
  readonly lighting: LightingMode
  readonly car: CarId
  /** Host's selected vehicle, synchronized before lineup choices are locked. */
  readonly hostCar?: CarId
  /** Omitted by older callers; normalized to clear when the race is opened. */
  readonly weather?: WeatherId
}

export interface NearbyStart extends Course {
  /** Local staging policy derived from the room's existing Cup schedule. */
  readonly stockCup?: true
  readonly weather: WeatherId
  /** Unique physical start pad assigned by the host. */
  readonly gridSlot: number
  /** The race scene is staged first; GO is scheduled after every scene is ready. */
  readonly startsAt?: number
}

export type Phase = 'idle' | 'opening' | 'hosting' | 'scanning' | 'connecting' | 'waiting' | 'preparing' | 'lobby' | 'share-review' | 'staging' | 'racing'
export type Purpose = 'race' | 'share'
