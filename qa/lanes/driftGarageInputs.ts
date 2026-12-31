import type { DriftControls } from '@/application/calibration/driftPilot'
import type { DriverInput } from '@/domain/race/raceState'
import { circuitLines, sprintLines } from '../../tests/fixtures/driftGarageLines'
export * from '@/application/calibration/driftPilot'

type Segment = readonly [ticks: number, steering: number, brakeTicks: number, throttle?: 0 | 1]
const neutral: DriverInput = { throttle: 0, steering: 0, braking: false }

function expand(segments: readonly Segment[]): DriverInput[] {
  return segments.flatMap(([ticks, steering, brakeTicks, throttle = 1]) => {
    const braking: DriverInput = { steering, throttle, braking: true }
    const driving: DriverInput = { steering, throttle, braking: false }
    return Array.from({ length: ticks }, (_, tick) => tick < brakeTicks ? braking : driving)
  })
}

function fixedTrace([name, segments]: [string, readonly Segment[]]): DriftControls {
  const inputs = expand(segments)
  return { name, begin: () => run => inputs[run.ticks] ?? neutral }
}

function traces(portfolio: Record<string, readonly Segment[]>): DriftControls[] {
  return Object.entries(portfolio).map(fixedTrace)
}

export const sprintTraces = traces(sprintLines)
export const circuitTraces = traces(circuitLines)
