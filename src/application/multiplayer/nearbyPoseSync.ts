import type { PaintChoice } from '@/domain/progression/carPaint'
import type { PaintColor } from '@/domain/progression/carPaint'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { GhostPose } from '@/application/race/ghostReplay'
import type { PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import type { RaceVehicle } from '@/domain/race/raceState'
import {
  decodePose, decodePoseBatch, encodePose, encodePoseBatch,
  Packet, POSE_PERIOD_MS,
  POSE_RECOVERY_MASK, POSE_SEQUENCE_MASK, WIRE_ROUND_MASK, type NearbyTireSample, type RemoteGhost,
} from '@/application/multiplayer/raceWire'

/** Preserve insertion order and avoid intermediate filter/map arrays per host send. */
export function activePosePackets(
  poses: ReadonlyMap<number, { readonly bytes: Uint8Array; readonly receivedAt: number }>,
  racers: ReadonlyMap<number, { readonly left?: boolean | undefined; readonly time?: number | null | undefined }>,
  now: number,
): Uint8Array[] {
  const packets: Uint8Array[] = []
  for (const [slot, value] of poses) {
    const racer = racers.get(slot)
    // A live pose can arrive before the room roster is updated. Keep it,
    // matching the original relay rule, until the roster says left or finished.
    if (racer?.left || racer?.time !== undefined || now - value.receivedAt > 2000) continue
    packets.push(value.bytes)
  }
  return packets
}

export interface NearbyVehiclePose extends GhostPose, Partial<NearbyTireSample> {
  readonly slot?: number
  readonly nearbyAppearance?: ShopAppearance
}

/** Lifecycle state belongs to the lobby; pose transport only reads it. */
export interface PoseRacer {
  ghost: RemoteGhost
  identity: PlayerIdentity
  paint?: PaintChoice
  skin?: VehicleSkinId
  neonColor?: PaintColor
  nearbyAppearance?: ShopAppearance
  name?: string
  time?: number | null
  driftPoints?: number
  left?: boolean
}

interface PosePacingCounts {
  missedDeadlines: number
  bridgeBlockedDeadlines: number
  maxAdmissionMs: number
  maxDispatchGapMs: number
}

interface PoseCounts {
  sent: number
  received: number
  sendFailed: number
  relayed: number
}

export class NearbyPoseSync {
  private readonly poseCounts: PoseCounts = { sent: 0, received: 0, sendFailed: 0, relayed: 0 }
  private readonly pacing: PosePacingCounts = { missedDeadlines: 0, bridgeBlockedDeadlines: 0, maxAdmissionMs: 0, maxDispatchGapMs: 0 }
  private nextBlockedAt = -Infinity
  private readonly latestPoses = new Map<number, { bytes: Uint8Array; receivedAt: number }>()
  private generation = 0
  private round = 0
  private sequence = 0
  private recovery = 0
  private lastSentAt = -Infinity
  private nextSendAt = -Infinity
  private poseSending = false
  private startAt: number | null = null

  constructor(
    private readonly send: (recipients: string[], bytes: Uint8Array) => Promise<void>,
    private readonly now: () => number,
    private readonly observePose?: (slot: number, sequence: number, accepted: boolean, at: number) => void,
  ) {}

  get counts(): PoseCounts & { pacing?: PosePacingCounts } { return { ...this.poseCounts, pacing: { ...this.pacing } } }
  get targetPoseHz(): number { return Math.round(1000 / POSE_PERIOD_MS) }

  resetCounts(): void {
    Object.assign(this.poseCounts, { sent: 0, received: 0, sendFailed: 0, relayed: 0 })
    Object.assign(this.pacing, { missedDeadlines: 0, bridgeBlockedDeadlines: 0, maxAdmissionMs: 0, maxDispatchGapMs: 0 })
    this.nextBlockedAt = -Infinity
  }

  /** Invalidate any late send completions when a room closes. */
  reset(): void {
    this.generation++
    this.resetCounts()
    this.latestPoses.clear()
    this.round = 0
    this.sequence = 0
    this.recovery = 0
    this.lastSentAt = -Infinity
    this.nextSendAt = -Infinity
    this.poseSending = false
    this.startAt = null
  }

  setStartAt(localStartsAt: number): void { this.startAt = localStartsAt }

  setRound(round: number): void { this.round = round & WIRE_ROUND_MASK }

  recovered(): void { this.recovery = (this.recovery + 1) & POSE_RECOVERY_MASK }

  update(
    vehicle: RaceVehicle,
    localSlot: number,
    hostId: string | null,
    recipients: string[],
    racers: ReadonlyMap<number, PoseRacer>,
  ): void {
    const now = this.now()
    // One compact batch is broadcast to all connected guests. Native Nearby
    // drops obsolete per-endpoint poses if a recipient is still congested.
    // Retain the 30 Hz deadline instead of resetting the cadence to each late
    // render frame. Otherwise missed vsyncs permanently lower the send rate.
    // Do not burst after a stall; at most one fresh pose per update, separated
    // by at least half a period. Never queue while bridge admission is pending.
    if (this.startAt === null || !this.canSend(now, recipients)) return
    const pose = encodePose(localSlot, this.sequence, this.recovery, { vehicle, round: this.round,
      sampleTimeMs: Math.round(now - this.startAt) })
    this.sequence = (this.sequence + 1) & POSE_SEQUENCE_MASK
    if (!hostId) this.latestPoses.set(localSlot, { bytes: pose, receivedAt: now })
    const bytes = hostId ? pose : encodePoseBatch(
      activePosePackets(this.latestPoses, racers, now))
    this.dispatch(recipients, bytes, now)
  }

  /** The host's local simulation stops at its finish, but the room remains
   * authoritative for the remaining racers. Incoming guest poses drive this
   * bounded relay without inventing another local position or running a timer. */
  relayRemaining(recipients: string[], racers: ReadonlyMap<number, PoseRacer>): void {
    const now = this.now()
    if (this.startAt === null || !this.canSend(now, recipients)) return
    const packets = activePosePackets(this.latestPoses, racers, now)
    if (packets.length) this.dispatch(recipients, encodePoseBatch(packets), now)
  }

  private canSend(now: number, recipients: readonly string[]): boolean {
    if (!recipients.length || now + 2 < this.nextSendAt || now - this.lastSentAt < POSE_PERIOD_MS / 2) return false
    if (!this.poseSending) return true
    if (now + 2 >= this.nextBlockedAt) {
      this.pacing.bridgeBlockedDeadlines++
      this.nextBlockedAt = now + POSE_PERIOD_MS
    }
    return false
  }

  private dispatch(recipients: string[], bytes: Uint8Array, now: number): void {
    const deadline = Number.isFinite(this.nextSendAt) ? this.nextSendAt : now
    const periods = Math.max(1, Math.floor((now + 2 - deadline) / POSE_PERIOD_MS) + 1)
    this.pacing.missedDeadlines += periods - 1
    if (Number.isFinite(this.lastSentAt)) this.pacing.maxDispatchGapMs = Math.max(this.pacing.maxDispatchGapMs, now - this.lastSentAt)
    this.nextSendAt = deadline + periods * POSE_PERIOD_MS
    this.nextBlockedAt = this.nextSendAt
    this.lastSentAt = now
    this.poseSending = true
    this.poseCounts.sent++
    const active = this.generation
    // Release the admission gate in the first settlement microtask, not a
    // catch/finally chain that can unnecessarily block the next update.
    void this.send(recipients, bytes).then(
      () => this.completeSend(active, now, false),
      () => this.completeSend(active, now, true),
    )
  }

  private completeSend(active: number, startedAt: number, failed: boolean): void {
    if (active !== this.generation) return
    this.pacing.maxAdmissionMs = Math.max(this.pacing.maxAdmissionMs, this.now() - startedAt)
    if (failed) this.poseCounts.sendFailed++
    this.poseSending = false
  }

  /** Only consume position traffic; leave control/track messages to the lobby. */
  receive(
    bytes: Uint8Array,
    fromHost: boolean,
    guestSlot: number | undefined,
    localSlot: number,
    racers: ReadonlyMap<number, PoseRacer>,
  ): boolean {
    if (bytes[0] === Packet.PoseBatch && fromHost) {
      this.receiveBatch(bytes, localSlot, racers)
      return true
    }
    if (bytes[0] === Packet.Pose) {
      const packet = decodePose(bytes)
      const racer = packet && racers.get(packet.slot)
      if (!packet || packet.round !== this.round || !racer || racer.left || packet.slot === localSlot ||
          (!fromHost && packet.slot !== guestSlot)) return true
      const now = this.now()
      const accepted = this.receivePose(racer, packet, now)
      if (accepted && !fromHost) {
        this.latestPoses.set(packet.slot, { bytes: new Uint8Array(bytes), receivedAt: now })
        this.poseCounts.relayed++
      }
      return true
    }
    return false
  }

  private receiveBatch(bytes: Uint8Array, localSlot: number, racers: ReadonlyMap<number, PoseRacer>): void {
    const packets = decodePoseBatch(bytes)
    if (!packets || packets.some(packet => packet.round !== this.round)) return
    const now = this.now()
    for (const packet of packets) {
      const racer = racers.get(packet.slot)
      if (!racer || racer.left || packet.slot === localSlot) continue
      this.receivePose(racer, packet, now)
    }
  }

  private receivePose(racer: PoseRacer, packet: NonNullable<ReturnType<typeof decodePose>>, now: number): boolean {
    this.poseCounts.received++
    const accepted = this.acceptPose(racer, packet, now)
    this.observePose?.(packet.slot, packet.sequence, accepted, now)
    return accepted
  }

  private acceptPose(racer: PoseRacer, packet: NonNullable<ReturnType<typeof decodePose>>, now: number): boolean {
    if (this.startAt === null) return false
    return racer.ghost.receive(packet, now, this.startAt + packet.sampleTimeMs)
  }

  remotePoses(racers: ReadonlyMap<number, PoseRacer>, localSlot: number): NearbyVehiclePose[] {
    const time = this.now()
    return [...racers].flatMap(([slot, racer]) => {
      const pose = slot !== localSlot && !racer.left && racer.time === undefined ? racer.ghost.pose(time) : null
      if (!pose) return []
      return [{ ...pose, ...racer.ghost.tireSampleAt(pose.t, time), slot, identity: racer.identity,
        ...(racer.nearbyAppearance ? { nearbyAppearance: racer.nearbyAppearance } : {}),
        ...(racer.paint && racer.paint !== 'factory' ? { paint: racer.paint } : {}),
        ...(racer.skin ? { skin: racer.skin } : {}),
        ...(racer.neonColor ? { neonColor: racer.neonColor } : {}) }]
    })
  }

}
