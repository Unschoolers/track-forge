import type { CarId } from '@/domain/model'
import { calculateGearboxTone, type GearboxTone } from './gearbox'

export interface EngineInput {
  readonly speedRatio: number
  readonly throttle: number
  readonly cornering: number
  readonly boosting: boolean
}

export interface EngineMix {
  readonly rate: number
  readonly gain: number
  readonly cutoff: number
  readonly accent: boolean
}

// Each reference pitch maps the gearbox's nominal frequency to that car's sample loop.
const VOICES = {
  blue: { reference: 139, gain: .096, cutoff: 4_800, shiftSeconds: .13 },
  red: { reference: 175, gain: .076, cutoff: 5_600, shiftSeconds: .10 },
  green: { reference: 156, gain: .087, cutoff: 4_200, shiftSeconds: .12 },
  yellow: { reference: 149, gain: .096, cutoff: 3_600, shiftSeconds: .16 },
} as const
const RESPONSE = { speedSeconds: .19, steeringSeconds: .10, fullPull: .063, cruise: .40, deceleration: .022, overrun: .79 }
const SHIFT = { minimumLoad: .52, separation: .29, cut: .26, hold: .32, blip: .14, revMatch: .05 }
const MIX = { coastGain: .26, coastCutoff: 830, idleGain: .67, revGain: .24 }

function unit(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

/** One per audible car. The caller supplies audio time in seconds, independent of draw rate. */
export class EngineVoice {
  private gear: number | undefined
  private lastTime: number | undefined
  private rollingSpeed = 0
  private steering = 0
  private shiftTime = -Infinity
  private shift: GearboxTone['shift'] = 'none'

  constructor(private readonly car: CarId) {}

  update(input: EngineInput, now: number): EngineMix {
    const speed = unit(input.speedRatio)
    if (this.lastTime === undefined) this.rollingSpeed = speed
    const elapsed = Math.max(0, now - (this.lastTime ?? now))
    this.lastTime = now
    this.rollingSpeed += (speed - this.rollingSpeed) * (1 - Math.exp(-elapsed / RESPONSE.speedSeconds))
    this.steering += (unit(Math.abs(input.cornering)) - this.steering) * (1 - Math.exp(-elapsed / RESPONSE.steeringSeconds))
    const tone = calculateGearboxTone(this.car, speed, input.throttle, this.gear, this.steering)
    this.gear = tone.gear

    // Auto-accelerate holds the pedal down even at terminal speed. Let that note settle.
    const speedChange = speed - this.rollingSpeed
    const pull = unit(speedChange / RESPONSE.fullPull)
    // Under hard braking several gear boundaries can pass in a fraction of a second.
    // Blend toward road speed between rev matches to keep the run-down continuous.
    const overrun = unit(-speedChange / RESPONSE.deceleration) * RESPONSE.overrun
    const frequency = tone.frequency - Math.max(0, tone.frequency - tone.coastFrequency) * overrun
    const load = tone.load * (RESPONSE.cruise + (1 - RESPONSE.cruise) * pull)
    const accent = this.beginShift(tone, input.boosting, now)
    const voice = VOICES[this.car]
    const progress = Math.min(1, (now - this.shiftTime) / voice.shiftSeconds)
    const blip = this.shift === 'down' && progress < 1 ? Math.sin(Math.PI * progress) : 0
    const engagement = this.shift === 'up' ? unit((progress - SHIFT.hold) / (1 - SHIFT.hold)) : 1
    const drive = load * (SHIFT.cut + (1 - SHIFT.cut) * engagement) + SHIFT.blip * blip
    return {
      rate: frequency / voice.reference * (1 + SHIFT.revMatch * blip),
      gain: voice.gain * (MIX.coastGain + drive) * (MIX.idleGain + MIX.revGain * frequency / voice.reference),
      cutoff: MIX.coastCutoff + voice.cutoff * drive,
      accent,
    }
  }

  private beginShift(tone: GearboxTone, boosting: boolean, now: number): boolean {
    if (tone.shift === 'none' || boosting || now - this.shiftTime < SHIFT.separation) return false
    if (tone.shift === 'up' && tone.load < SHIFT.minimumLoad) return false
    this.shift = tone.shift
    this.shiftTime = now
    return tone.shift === 'up'
  }
}
