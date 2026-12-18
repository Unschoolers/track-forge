import { clamp, wrapAngleRadians } from '@/domain/geometry/math'

const MAX_LEAN = 0.24
const LEAN_PER_TURN_RATE = 0.085
const FREQUENCY = 18
const DECAY = 7
const MAX_FRAME = 0.1

/** Cosmetic, underdamped angular spring. Nearby poses supply headings only. */
export class AntennaSpring {
  private heading: number | undefined
  private lean = 0
  private velocity = 0

  step(angle: number, dt: number, yawRate?: number): number {
    if (dt === 0) return this.lean
    const delta = wrapAngleRadians(angle - (this.heading ?? angle))
    this.heading = angle
    if (!(dt > 0 && dt <= MAX_FRAME) || Math.abs(delta) > Math.PI / 3) {
      this.velocity = 0
      this.lean = 0
      return 0
    }
    // Trailing the car's rotation makes the tip lag, then rebound on release.
    const target = clamp(-(yawRate ?? delta / dt) * LEAN_PER_TURN_RATE, -MAX_LEAN, MAX_LEAN)
    const offset = this.lean - target
    const quadrature = (this.velocity + DECAY * offset) / FREQUENCY
    const damping = Math.exp(-DECAY * dt)
    const cosine = damping * Math.cos(FREQUENCY * dt)
    const sine = damping * Math.sin(FREQUENCY * dt)
    const next = offset * cosine + quadrature * sine
    this.velocity = FREQUENCY * (quadrature * cosine - offset * sine) - DECAY * next
    this.lean = target + next
    return this.lean
  }
}
