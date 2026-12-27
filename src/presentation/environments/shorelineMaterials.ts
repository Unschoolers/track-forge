import type { EnvironmentPalette, ShorelineBand } from './types'
export type { ShorelineBand } from './types'

/** Low-contrast soil banks for the vector overview.
 * These are symmetric presentation bands; the centerline remains the
 * authoritative hazard boundary. No terrain cells are added. */
export const MEADOW_SHORELINE = {
  day: [
    { width: 18, color: 0x657344, alpha: 0.43 },
    { width: 12, color: 0x81734d, alpha: 0.51 },
    { width: 6, color: 0x675a3f, alpha: 0.52 },
    { width: 1.6, color: 0x708f70, alpha: 0.42 },
  ],
  night: [
    { width: 18, color: 0x344635, alpha: 0.43 },
    { width: 12, color: 0x5c5743, alpha: 0.5 },
    { width: 6, color: 0x4a5543, alpha: 0.52 },
    { width: 1.6, color: 0x647e6e, alpha: 0.42 },
  ],
} as const satisfies Record<'day' | 'night', readonly ShorelineBand[]>

export const MAX_SHORELINE_HALF_WIDTH = 9

export function shorelineBands(palette: EnvironmentPalette, night: boolean): readonly ShorelineBand[] {
  return palette.shorelineBands ?? [
    { width: 3.5, color: palette.shorelineLand, alpha: 0.9 },
    { width: 1.2, color: palette.waterShoreline ?? (night ? 0x7eb4c1 : 0xc1edf2), alpha: 0.75 },
  ]
}

/** Low-frequency variation in world space, shared by the shore and shallows.
 * Continuous lobes keep the wet line organic across long straight edges. */
export function shorelineVariation(x: number, y: number): number {
  const contour = x * 0.043 + y * 0.061
  const grain = x * 0.119 - y * 0.084
  return 0.5 + 0.31 * Math.sin(contour + 0.44 * Math.sin(grain)) + 0.14 * Math.sin(grain) +
    0.05 * Math.sin(x * 0.143 + y * 0.173)
}
