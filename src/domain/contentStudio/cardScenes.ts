import { STUDIO_RARITIES, type StudioRarity } from './catalog.js'
import { decodeCardBackground, type CardBackground } from './cardBackground.js'
import { decodeCardFraming, type CardFraming } from './cardFraming.js'

export type { CardBackground } from './cardBackground.js'

export interface CardScene {
  readonly background?: CardBackground
  readonly framing?: CardFraming
}
export type RacerScenes = Readonly<Partial<Record<StudioRarity, CardScene>>>

function decodeScene(raw: unknown): CardScene {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
    Object.keys(raw).some(key => key !== 'background' && key !== 'framing')) throw new Error('Invalid card scene.')
  const background = 'background' in raw ? decodeCardBackground(raw.background) : undefined
  const framing = 'framing' in raw ? decodeCardFraming(raw.framing) : undefined
  if (('background' in raw && !background) || ('framing' in raw && !framing) || (!background && !framing)) {
    throw new Error('Invalid card background or driver placement.')
  }
  return { ...(background ? { background } : {}), ...(framing ? { framing } : {}) }
}

export function decodeRacerScenes(raw: unknown): RacerScenes {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid racer scenes.')
  const scenes: Partial<Record<StudioRarity, CardScene>> = {}
  for (const [key, scene] of Object.entries(raw)) {
    const tier = STUDIO_RARITIES.find(rarity => rarity === key)
    if (!tier) throw new Error('Unknown card rarity.')
    scenes[tier] = decodeScene(scene)
  }
  return scenes
}

/** Backgrounds follow Common independently. Placement follows the actual cutout. */
export function resolveRacerScene(scenes: RacerScenes | undefined, rarity: StudioRarity, useCommonArt = false): CardScene {
  const background = scenes?.[rarity]?.background ?? scenes?.Common?.background
  const framing = scenes?.[rarity]?.framing ?? (useCommonArt ? scenes?.Common?.framing : undefined)
  return { ...(background ? { background } : {}), ...(framing ? { framing } : {}) }
}
