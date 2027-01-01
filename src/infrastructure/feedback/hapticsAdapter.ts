import type {
  FeedbackEvent,
  FeedbackPort,
} from '@/application/ports/feedback'

type PulseKind = 'grass' | 'grip' | 'landing' | 'drift-multiplier' | 'other'

const CONE_PULSE = { minimumMs: 8, rangeMs: 6 }
const GRIP_PULSE = { minimumMs: 8, rangeMs: 8, intervalMs: 270, intervalRangeMs: 95 }
const JUMP_PULSE = { compressionMs: 28, compressionRangeMs: 38, reboundGapMs: 18, reboundMs: 10, reboundRangeMs: 14 }
const DRIFT_TIMING = { qualificationMs: 23, linkMs: 18, gapMs: 28, accentMs: 32 }
const DRIFT_PULSE = {
  qualified: [DRIFT_TIMING.qualificationMs],
  multiplier: [DRIFT_TIMING.linkMs, DRIFT_TIMING.gapMs, DRIFT_TIMING.accentMs],
}

function positionPattern({ direction, place }: Extract<FeedbackEvent, { type: 'position-change' }>): number[] {
  if (direction === 'loss') return [42]
  return place === 1 ? [18, 25, 40, 30, 48] : [15, 25, 32]
}

export class HapticsAdapter implements FeedbackPort {
  private surface: string | undefined
  private nextGrassAt = 0
  private nextGripAt = 0
  private activeUntil = 0
  private activeKind: PulseKind | undefined

  constructor(
    private readonly vibrate:
      | ((pattern: number | number[]) => boolean)
      | undefined,
    private enabled: boolean,
    private readonly now: () => number = () => performance.now(),
  ) {}

  unlock(): void {}

  setEnabled(enabled: boolean): void {
    if (this.enabled && !enabled) this.silenceContinuous()
    this.enabled = enabled
  }

  handle(event: FeedbackEvent): void {
    if (!this.enabled || !this.vibrate) return
    if (event.type === 'surface') {
      this.handleSurface(event)
      return
    }
    if (event.type === 'tire-slip') {
      if (event.gripLoss) this.handleGripLoss(event.gripLoss)
      return
    }
    if (event.type === 'cone-hit' && this.hasPriorityPulse()) return
    // The Vibration API replaces an in-progress pattern on each call.
    // Do not let a curb, UI or position cue erase the landing impact.
    if (event.type !== 'landing' && event.type !== 'finish' &&
      this.activeKind === 'landing' && this.now() < this.activeUntil) return

    this.handlePulse(event)
  }

  private handlePulse(event: Exclude<FeedbackEvent, { type: 'surface' | 'tire-slip' }>): void {
    switch (event.type) {
      case 'landing': this.handleLanding(event); break
      case 'cone-hit': this.handleConeHit(event.strength); break
      case 'curb': this.pulse([12]); break
      case 'boost-ignition': this.pulse([18]); break
      case 'drift-qualified': this.pulse(DRIFT_PULSE.qualified); break
      case 'drift-multiplier': this.pulse(DRIFT_PULSE.multiplier, 'drift-multiplier'); break
      case 'finish': this.pulse(event.place === 1 ? [35, 45, 45, 45, 95] : [30, 35, 30, 35, 80]); break
      case 'position-change': this.pulse(positionPattern(event)); break
      case 'ui': this.pulse(event.emphasis === 'danger' ? [18, 25, 28] : [8]); break
    }
  }

  private handleConeHit(strength: number): void {
    const force = Math.max(0, Math.min(1, strength))
    this.pulse(Math.round(CONE_PULSE.minimumMs + CONE_PULSE.rangeMs * force))
  }

  private hasPriorityPulse(): boolean {
    return (this.activeKind === 'landing' || this.activeKind === 'drift-multiplier') && this.now() < this.activeUntil
  }

  private handleLanding({ strength, jump }: Extract<FeedbackEvent, { type: 'landing' }>): void {
    const force = Math.max(0, Math.min(1, strength))
    const pattern = jump ? [
      Math.round(JUMP_PULSE.compressionMs + JUMP_PULSE.compressionRangeMs * force),
      JUMP_PULSE.reboundGapMs,
      Math.round(JUMP_PULSE.reboundMs + JUMP_PULSE.reboundRangeMs * force),
    ] : Math.round(50 + 50 * force)
    this.pulse(pattern, 'landing')
  }

  private handleGripLoss(strength: number): void {
    const now = this.now()
    if (now < this.nextGripAt || now < this.activeUntil) return
    const force = Math.max(0, Math.min(1, strength))
    this.pulse(Math.round(GRIP_PULSE.minimumMs + GRIP_PULSE.rangeMs * force), 'grip')
    this.nextGripAt = now + GRIP_PULSE.intervalMs - GRIP_PULSE.intervalRangeMs * force
  }

  private handleSurface(event: Extract<FeedbackEvent, { type: 'surface' }>): void {
    const now = this.now()
    const changed = event.surface !== this.surface
    this.surface = event.surface
    if (event.surface !== 'grass' || event.speedRatio <= 0.1 || event.grounded === false) {
      this.nextGrassAt = 0
      this.releaseSurfacePulse(event.grounded, now)
      if (changed && event.surface !== 'street' && event.surface !== 'grass' &&
        event.speedRatio > 0.1 && event.grounded !== false && now >= this.activeUntil) this.pulse([6])
      return
    }
    if (now < this.nextGrassAt || now < this.activeUntil) return
    const speed = Math.min(1, event.speedRatio)
    // Brief, sparse pulses: no timers, no vibration call per simulation tick.
    this.pulse([Math.round(18 + 10 * speed)], 'grass')
    this.nextGrassAt = now + Math.round(220 - 100 * speed)
  }

  private releaseSurfacePulse(grounded: boolean | undefined, now: number): void {
    if (now >= this.activeUntil) return
    if (this.activeKind === 'grass' || (this.activeKind === 'grip' && grounded === false)) this.cancel()
  }

  private pulse(pattern: number | number[], kind: PulseKind = 'other'): void {
    if (!this.vibrate?.(pattern)) return
    this.activeKind = kind
    this.activeUntil = this.now() + (typeof pattern === 'number'
      ? pattern
      : pattern.reduce((total, duration) => total + duration, 0))
  }

  private cancel(): void {
    this.vibrate?.(0)
    this.activeKind = undefined
    this.activeUntil = 0
  }

  silenceContinuous(): void {
    this.surface = undefined
    this.nextGrassAt = 0
    this.nextGripAt = 0
    if (this.activeKind !== undefined && this.now() < this.activeUntil) this.cancel()
    this.activeKind = undefined
    this.activeUntil = 0
  }

  destroy(): void {
    this.setEnabled(false)
  }
}
