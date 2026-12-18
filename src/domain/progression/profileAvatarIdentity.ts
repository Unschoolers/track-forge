import { avatarAsset, decodeRacerRef, type RacerRef } from '../contentStudio/racers.js'
import { isCarId, type CarId } from '../carId.js'
import { RACER_CARD_RARITIES, type RacerCardRarity } from './seasonalFeature.js'

import { isStarterAvatarId } from './starterAvatars.js'
export { STARTER_AVATARS, isStarterAvatarId } from './starterAvatars.js'
export type ProfileAvatar = { readonly starterId: string; readonly rarity: 'Common' } | { readonly car: CarId; readonly rarity: RacerCardRarity; readonly racerReward?: RacerRef }
export function decodeProfileAvatar(value: unknown): ProfileAvatar | undefined {
  if (!value || typeof value !== 'object') return undefined
  const item = value as Record<string, unknown>
  if (isStarterAvatarId(item.starterId) && item.rarity === 'Common') return { starterId: item.starterId, rarity: 'Common' }
  if (isCarId(item.car) && RACER_CARD_RARITIES.some(rarity => rarity === item.rarity)) {
    if (item.racerReward === undefined) return { car: item.car, rarity: item.rarity as RacerCardRarity }
    try {
      const racerReward = decodeRacerRef(item.racerReward)
      if (!('id' in avatarAsset(racerReward, item.rarity as RacerCardRarity))) return undefined
      return { car: item.car, rarity: item.rarity as RacerCardRarity, racerReward }
    } catch { return undefined }
  }
  return undefined
}
