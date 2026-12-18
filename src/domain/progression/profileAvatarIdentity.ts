import { isCarId, type CarId } from '../carId.js'
import { RACER_CARD_RARITIES, type RacerCardRarity } from './seasonalFeature.js'

/** Portrait identities and their wire validation are independent of Cup awards. */
const names = ['Street Racer', 'Precision Driver', 'Rally Mechanic', 'Drift Queen', 'Ice Cold Pro', 'Rebel', 'Veteran', 'Rally Specialist', 'Daredevil', 'Speed Demon', 'Rookie', 'Underground Racer', 'Strategist', 'Champion', 'Wildcard', 'Fearless Rookie'] as const
export const STARTER_AVATARS: readonly { readonly id: string; readonly label: string }[] = names.map(label => ({ id: `starter:${label.toLowerCase().replaceAll(' ', '-')}`, label }))
export type ProfileAvatar = { readonly starterId: string; readonly rarity: 'Common' } | { readonly car: CarId; readonly rarity: RacerCardRarity }
export function isStarterAvatarId(id: unknown): id is string { return typeof id === 'string' && STARTER_AVATARS.some(avatar => avatar.id === id) }
export function decodeProfileAvatar(value: unknown): ProfileAvatar | undefined {
  if (!value || typeof value !== 'object') return undefined
  const item = value as Record<string, unknown>
  if (isStarterAvatarId(item.starterId) && item.rarity === 'Common') return { starterId: item.starterId, rarity: 'Common' }
  if (isCarId(item.car) && RACER_CARD_RARITIES.some(rarity => rarity === item.rarity)) return { car: item.car, rarity: item.rarity as RacerCardRarity }
  return undefined
}
