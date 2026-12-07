import { WIRE_PLAYER_COUNT } from './raceWire'

/**
 * Fixed-size, allocation-free-on-receive Nearby telemetry.
 * Sequence jumps show missing samples, not necessarily radio packet loss:
 * the sender may intentionally skip old frames when a peer is congested.
 */
const GAP_BOUNDS_MS = [34, 50, 100, 150, 250, 500, 1000, 2000] as const
const POSE_EXPIRY_MS = 2000

class StreamStats {
  private accepted = 0
  private rejected = 0
  private lastSequence: number | undefined
  private lastAt: number | undefined
  private firstAt: number | undefined
  private totalGapMs = 0
  private maxGapMs = 0
  private sequenceJumps = 0
  private skippedSamples = 0
  private readonly gaps = new Uint32Array(GAP_BOUNDS_MS.length + 1)

  record(sequence: number, accepted: boolean, at: number): void {
    if (!accepted) { this.rejected++; return }
    this.accepted++
    if (this.lastSequence !== undefined) {
      const advance = (sequence - this.lastSequence) & 0xffff
      if (advance > 1 && advance < 0x8000) {
        this.sequenceJumps++
        this.skippedSamples += advance - 1
      }
    }
    if (this.lastAt === undefined) this.firstAt = at
    else {
      const gap = Math.max(0, at - this.lastAt)
      this.totalGapMs += gap
      this.maxGapMs = Math.max(this.maxGapMs, gap)
      let bucket = 0
      for (const bound of GAP_BOUNDS_MS) {
        if (gap <= bound) break
        bucket++
      }
      const previous = this.gaps[bucket]
      if (previous === undefined) throw new Error('Invalid telemetry gap bucket.')
      this.gaps[bucket] = previous + 1
    }
    this.lastAt = at
    this.lastSequence = sequence
  }

  snapshot(now: number, origin: number, expiryMs: number) {
    const gaps = Math.max(0, this.accepted - 1)
    const silenceMs = this.lastAt === undefined ? null : Math.round(Math.max(0, now - this.lastAt))
    const percentileUpperBound = (fraction: number): number | null => {
      if (!gaps) return null
      const rank = Math.ceil(gaps * fraction)
      let count = 0
      for (const [index, samples] of this.gaps.entries()) {
        count += samples
        if (count >= rank) return GAP_BOUNDS_MS[index] ?? Math.ceil(this.maxGapMs)
      }
      return null
    }
    return {
      accepted: this.accepted, rejectedStaleOrDuplicate: this.rejected,
      sequenceJumps: this.sequenceJumps, skippedSamples: this.skippedSamples,
      firstAtMs: this.firstAt === undefined ? null : Math.round(this.firstAt - origin),
      lastAtMs: this.lastAt === undefined ? null : Math.round(this.lastAt - origin),
      lastSequence: this.lastSequence ?? null, silenceMs,
      expired: silenceMs !== null && silenceMs > expiryMs,
      meanGapMs: gaps ? Math.round(this.totalGapMs / gaps) : null,
      maxGapMs: gaps ? Math.round(this.maxGapMs) : null,
      p95GapUpperBoundMs: percentileUpperBound(0.95),
      gapsOver250Ms: this.gaps.slice(5).reduce((sum, count) => sum + count, 0),
      gapsOver500Ms: this.gaps.slice(6).reduce((sum, count) => sum + count, 0),
      gapsOver2000Ms: this.gaps[8],
    }
  }
}

/** Collect only counters/timestamps on receive; allocate detailed JSON on explicit export. */
export class NearbyNetworkTelemetry {
  private readonly poses = Array.from({ length: WIRE_PLAYER_COUNT }, () => new StreamStats())
  private readonly progress = Array.from({ length: WIRE_PLAYER_COUNT }, () => new StreamStats())

  recordPose(slot: number, sequence: number, accepted: boolean, at: number): void {
    this.poses[slot]?.record(sequence, accepted, at)
  }

  recordProgress(slot: number, sequence: number, accepted: boolean, at: number): void {
    this.progress[slot]?.record(sequence, accepted, at)
  }

  snapshot(now: number, origin: number) {
    return this.poses.map((pose, slot) => {
      const progress = this.progress[slot]
      if (!progress) throw new Error('Missing Nearby progress telemetry slot.')
      return {
        slot,
        pose: pose.snapshot(now, origin, POSE_EXPIRY_MS),
        progress: progress.snapshot(now, origin, 1500),
      }
    })
  }
}
