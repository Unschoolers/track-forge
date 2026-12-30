export type DriftSegment = readonly [ticks: number, steering: number, brakeTicks: number]

// Blue at full throttle. One brake tap through both halves of the S, then a fresh tap for the hairpin.
export const driftSprintInputs: readonly DriftSegment[] = [
  [73, 0, 0], [52, -1, 6], [10, 0, 0], [86, 1, 0], [31, 0, 0], [271, -1, 6], [86, 0, 0],
]

export const driftCircuitInputs: readonly DriftSegment[] = [
  [78, 0, 0], [190, -1, 6], [116, 0, 0], [209, -1, 6], [111, 0, 0],
  [209, -1, 6], [109, 0, 0], [224, -1, 6], [94, 0, 0],
]
