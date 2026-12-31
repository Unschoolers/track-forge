import type { CarId } from '@/domain/carId'
import { clamp } from '@/domain/geometry/math'
import type { DriftBuild } from './driftBuild'
import { DRIFT_LINE_HOLDOUT_COUNT, replayDriftLine, type DriftLineInput, type DriftLinePedals } from './driftLineEvidence'
import type { Layout } from './driftLayouts'

interface Perturbation {
  readonly steeringScale?: number
  readonly steeringBias?: number
  readonly brakeShift?: number
}

// Twelve fixed, deliberately untouched perturbations of the winning command stream.
// These probe open-loop trace sensitivity, not human driving or a finish-rate forecast.
const perturbations: readonly Perturbation[] = [
  { steeringScale: 0.985 }, { steeringScale: 1.015 }, { steeringScale: 0.97 }, { steeringScale: 1.03 },
  { steeringBias: -0.01 }, { steeringBias: 0.01 }, { steeringBias: -0.025 }, { steeringBias: 0.025 },
  { brakeShift: -1 }, { brakeShift: 1 }, { brakeShift: -2 }, { brakeShift: 2 },
]

function perturbLine(inputs: readonly DriftLineInput[], perturbation: Perturbation): readonly DriftLineInput[] {
  const { steeringScale = 1, steeringBias = 0, brakeShift = 0 } = perturbation
  return inputs.map<DriftLineInput>(([steering, throttle], index) => [
    clamp(steering * steeringScale + steeringBias, -1, 1),
    throttle,
    inputs[index - brakeShift]?.[2] ?? false,
  ])
}

interface DriftLineScope {
  readonly layout: Layout
  readonly car: CarId
  readonly build: DriftBuild
}

export function evaluateDriftLineHoldout({ layout, car, build }: DriftLineScope, pedals: DriftLinePedals,
  inputs: readonly DriftLineInput[], replay: typeof replayDriftLine = replayDriftLine) {
  if (perturbations.length !== DRIFT_LINE_HOLDOUT_COUNT) throw new Error('Unexpected Drift line holdout count')
  const points = perturbations.map(perturbation => replay(layout, car, build, pedals, perturbLine(inputs, perturbation))?.points ?? 0)
  return {
    points,
    mean: points.reduce((sum, score) => sum + score, 0) / points.length,
    finishes: points.filter(score => score > 0).length,
  }
}
