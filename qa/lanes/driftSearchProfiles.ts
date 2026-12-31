import { adaptiveControls, type CircuitPolicy, type DriftControls } from './driftGarageInputs'

interface DriverStyle extends CircuitPolicy {
  readonly liftSpeed: number
  readonly liftBand: number
}

// All drivers share the same feedback controller. A lift band gives the manual
// driver room to coast before pressing the accelerator again.
const styles: readonly DriverStyle[] = [
  { name: 'close', gain: 3.1, lookAhead: 8, targetSpeed: 198, driftHeading: 0.43, tapTicks: 5, liftSpeed: 243, liftBand: 18 },
  { name: 'close-wide', gain: 3.05, lookAhead: 9, targetSpeed: 199, driftHeading: 0.57, tapTicks: 5, liftSpeed: 246, liftBand: 19 },
  { name: 'close-fast', gain: 2.2, lookAhead: 9, targetSpeed: 263, driftHeading: 0.44, tapTicks: 7, liftSpeed: 234, liftBand: 16 },
  { name: 'close-shallow', gain: 3.2, lookAhead: 10, targetSpeed: 232, driftHeading: 0.31, tapTicks: 5, liftSpeed: 242, liftBand: 18 },
  { name: 'medium', gain: 2.2, lookAhead: 12, targetSpeed: 233, driftHeading: 0.44, tapTicks: 5, liftSpeed: 245, liftBand: 22 },
  { name: 'balanced', gain: 3.4, lookAhead: 14, targetSpeed: 233, driftHeading: 0.39, tapTicks: 6, liftSpeed: 245, liftBand: 20 },
  { name: 'long-gentle', gain: 1.7, lookAhead: 18, targetSpeed: 236, driftHeading: 0.42, tapTicks: 6, liftSpeed: 248, liftBand: 21 },
  { name: 'long-sharp', gain: 4.7, lookAhead: 17, targetSpeed: 237, driftHeading: 0.39, tapTicks: 6, liftSpeed: 251, liftBand: 23 },
  { name: 'late-wide', gain: 3.55, lookAhead: 20, targetSpeed: 198, driftHeading: 0.69, tapTicks: 8, liftSpeed: 243, liftBand: 18,
    lateEntry: { delay: 59, speed: 188, threshold: 0.01, holdTicks: 20, holdLock: 0.93 } },
  { name: 'late-compact', gain: 4.85, lookAhead: 11, targetSpeed: 169, driftHeading: 0.83, tapTicks: 6, liftSpeed: 241, liftBand: 18,
    lateEntry: { delay: 43, speed: 159, threshold: 0.05, holdTicks: 18, holdLock: 0.5 } },
  { name: 'late-light', gain: 3.6, lookAhead: 13, targetSpeed: 178, driftHeading: 0.74, tapTicks: 6, liftSpeed: 242, liftBand: 23,
    lateEntry: { delay: 35, speed: 160, threshold: 0.06, holdTicks: 14, holdLock: 0.63 } },
  { name: 'late-firm', gain: 4.15, lookAhead: 16, targetSpeed: 187, driftHeading: 0.67, tapTicks: 7, liftSpeed: 249, liftBand: 21,
    lateEntry: { delay: 49, speed: 170, threshold: 0.08, holdTicks: 22, holdLock: 0.75 } },
]

interface Variation {
  readonly name: string
  readonly gain: number
  readonly samples: number
  readonly speed: number
  readonly heading: number
  readonly tap: number
  readonly delay: number
  readonly hold: number
}

const searchVariations: readonly Variation[] = [
  { name: 'inside', gain: -0.12, samples: -1, speed: -5, heading: 0.03, tap: 0, delay: -3, hold: 2 },
  { name: 'outside', gain: 0.14, samples: 1, speed: 5, heading: -0.035, tap: 1, delay: 3, hold: -2 },
]

const validationVariations: readonly Variation[] = [
  { name: 'short', gain: 0.33, samples: -2, speed: 3, heading: -0.05, tap: -1, delay: 5, hold: -3 },
  { name: 'long', gain: -0.31, samples: 2, speed: -2, heading: 0.055, tap: 0, delay: -5, hold: 1 },
  { name: 'early', gain: 0.09, samples: 0, speed: -8, heading: -0.02, tap: 2, delay: -7, hold: -4 },
  { name: 'late', gain: -0.05, samples: 0, speed: 8, heading: 0.02, tap: -1, delay: 7, hold: 4 },
]

function manualLift(controls: DriftControls, liftSpeed: number, resumeSpeed: number): DriftControls {
  return {
    name: controls.name,
    begin() {
      const drive = controls.begin()
      let lifting = false
      return run => {
        const input = drive(run)
        if (input.braking) return input
        lifting = run.driver.speed >= (lifting ? resumeSpeed : liftSpeed)
        return lifting && input.throttle > 0 ? { ...input, throttle: 0 } : input
      }
    },
  }
}

function vary(style: DriverStyle, variation: Variation): DriftControls {
  const { lateEntry } = style
  const controls = adaptiveControls({
    name: `${style.name}-${variation.name}`,
    gain: style.gain + variation.gain,
    lookAhead: style.lookAhead + variation.samples,
    targetSpeed: style.targetSpeed + variation.speed,
    driftHeading: style.driftHeading + variation.heading,
    tapTicks: style.tapTicks + variation.tap,
    ...(lateEntry && { lateEntry: {
      ...lateEntry,
      delay: lateEntry.delay + variation.delay,
      speed: lateEntry.speed + variation.speed,
      holdTicks: lateEntry.holdTicks + variation.hold,
    } }),
  })
  const liftSpeed = style.liftSpeed + variation.speed
  return manualLift(controls, liftSpeed, liftSpeed - style.liftBand)
}

export const searchProfiles: readonly DriftControls[] = styles.flatMap(style =>
  searchVariations.map(variation => vary(style, variation)))
export const validationProfiles: readonly DriftControls[] = styles.flatMap(style =>
  validationVariations.map(variation => vary(style, variation)))
