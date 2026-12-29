export const DISTRICT_COUNTS = { 'old-town-block': 12, 'downtown-block': 8, 'freight-block': 12 } as const
export type DistrictFeature = keyof typeof DISTRICT_COUNTS
export const DISTRICT_FINISHES = 6
export const DISTRICT_CELL = 192
export const ORIGINAL_DISTRICT_COUNTS = { 'old-town-block': 8, 'downtown-block': 4, 'freight-block': 4 } as const

const CRANE_LOTS = { 0: true, 7: true, 11: true }

export function freightVariantFitsCrane(variant: number): boolean {
  return Object.hasOwn(CRANE_LOTS, variant)
}

// Stable occupancy for a few of the residential finishes. The shop and
// cafe terraces always keep their entrance lights on.
const HOME = { cycle: 5, courtyard: 4, terrace: 5, laundry: 10 }
export function houseLightsOn(variant: number, finish: number): boolean {
  if (!variant || variant === HOME.courtyard || variant === HOME.terrace || variant === HOME.laundry) return true
  return (variant + finish) % HOME.cycle !== 0
}
