/** Row order is part of the offline art contract. Indices are local to the feature. */
export const DESERT_FEATURES = {
  mesa: { sheet: 'habitat', offset: 0, count: 8 },
  palm: { sheet: 'habitat', offset: 8, count: 8 },
  casino: { sheet: 'strip', offset: 0, count: 8 },
  roadhouse: { sheet: 'outposts', offset: 0, count: 8 },
  frontier: { sheet: 'outposts', offset: 8, count: 4 },
  hangar: { sheet: 'outposts', offset: 12, count: 8 },
  paddock: { sheet: 'outposts', offset: 20, count: 4 },
} as const

export type DesertFeature = keyof typeof DESERT_FEATURES
export function isDesertFeature(feature: string): feature is DesertFeature {
  return Object.hasOwn(DESERT_FEATURES, feature)
}

export type Outpost = Extract<DesertFeature, 'roadhouse' | 'hangar' | 'frontier' | 'paddock'>

export function isOutpost(feature: string): feature is Outpost {
  return isDesertFeature(feature) && DESERT_FEATURES[feature].sheet === 'outposts'
}

export const RESORTS = [
  'Grand Wheelagio', 'Wheel of Misfortune', 'Caesars Parking', 'The Mirage',
  'Brake Even', 'The Last Resort', 'Snake Eyes', 'Drift Palace',
] as const

// Abductions, the saucer crash and the skeleton are occasional discoveries.
// Keep the roll independent of density so surviving lots never change identities.
const COW_ABDUCTION_VARIANT = 6
const SAUCER_CRASH_VARIANT = 7
const STILL_WAITING_VARIANT = 2
const SPECIALS = { hangar: [COW_ABDUCTION_VARIANT, SAUCER_CRASH_VARIANT], frontier: [STILL_WAITING_VARIANT] } as const
const SPECIAL_RATE = .09
const FRONTAGE_GROUPS = 2

// Alternate the saloon with secondary plots on the street. Off-street
// plots still choose freely from all three ordinary variants.
function frontierVariant(ordinary: number, parity?: number) {
  if (parity === undefined) return ordinary === STILL_WAITING_VARIANT ? ordinary + 1 : ordinary
  if (parity === 0) return 0
  return ordinary === 0 ? 1 : DESERT_FEATURES.frontier.count - 1
}

export function desertVariant(feature: DesertFeature, roll: number, parity?: number): number {
  const { count } = DESERT_FEATURES[feature]
  if (feature === 'frontier' || feature === 'hangar') {
    const rare = SPECIALS[feature]
    if (roll < SPECIAL_RATE) return rare[Math.floor(roll * rare.length / SPECIAL_RATE)] ?? rare[0]
    const ordinary = Math.floor((roll - SPECIAL_RATE) * (count - rare.length) / (1 - SPECIAL_RATE))
    return feature === 'frontier' ? frontierVariant(ordinary, parity) : ordinary
  }
  if (parity === undefined) return Math.floor(roll * count)
  return Math.floor(roll * count / FRONTAGE_GROUPS) * FRONTAGE_GROUPS + parity
}
