import { isCarId, type CarId } from '../carId.js'
import { canonicalOutfit, equippedAvatar, outfitCar, podiumOutfit, legendaryOutfit, type OutfitSelection } from './outfits.js'
import { RACER_CARD_RARITIES, racerCardOutfit, awardOutfit, type RacerCardAward, type RacerCardRarity } from './racerCards.js'
import type { AvatarReward } from './seasonalFeature.js'

const names = ['Street Racer', 'Precision Driver', 'Rally Mechanic', 'Drift Queen', 'Ice Cold Pro', 'Rebel', 'Veteran', 'Rally Specialist', 'Daredevil', 'Speed Demon', 'Rookie', 'Underground Racer', 'Strategist', 'Champion', 'Wildcard', 'Fearless Rookie'] as const
export const STARTER_AVATARS: readonly { readonly id: string; readonly label: string }[] = names.map(label => ({ id: `starter:${label.toLowerCase().replaceAll(' ', '-')}`, label }))
export type ProfileAvatar = { readonly starterId: string; readonly rarity: 'Common' } | { readonly car: CarId; readonly rarity: RacerCardRarity }
type Progress = { readonly profileAvatarId?: string | null; readonly ownedOutfits?: readonly string[]; readonly equippedOutfits?: OutfitSelection; readonly avatarRewards?: readonly AvatarReward[]; readonly racerCards?: readonly RacerCardAward[] }
export function isStarterAvatarId(id: unknown): id is string { return typeof id === 'string' && STARTER_AVATARS.some(avatar => avatar.id === id) }
export function decodeProfileAvatar(value: unknown): ProfileAvatar | undefined {
  if (!value || typeof value !== 'object') return undefined
  const item = value as Record<string, unknown>
  if (isStarterAvatarId(item.starterId) && item.rarity === 'Common') return { starterId: item.starterId, rarity: 'Common' }
  if (isCarId(item.car) && RACER_CARD_RARITIES.some(rarity => rarity === item.rarity)) return { car: item.car, rarity: item.rarity as RacerCardRarity }
  return undefined
}
function visibleCollectible(progress: Progress | null | undefined, id: string, car: CarId, reward: AvatarReward | undefined): boolean {
  const cards = progress?.racerCards?.filter(card => awardOutfit(card) === id) ?? []
  return !cards.length || cards.some(card => card.revealed) || Boolean(reward) ||
    (id === legendaryOutfit(car) && Boolean(progress?.ownedOutfits?.includes(podiumOutfit(car))))
}
export function profileAvatarOptions(progress: Progress | null | undefined): readonly { id: string; label: string; portrait: ProfileAvatar }[] {
  const options: { id: string; label: string; portrait: ProfileAvatar }[] = STARTER_AVATARS.map(({ id, label }) => ({ id, label, portrait: { starterId: id, rarity: 'Common' } }))
  const seen = new Set(options.map(option => option.id))
  for (const owned of progress?.ownedOutfits ?? []) {
    const id = canonicalOutfit(owned), car = outfitCar(id)
    if (!car || seen.has(id)) continue
    const reward = progress?.avatarRewards?.find(value => value.outfitId === id)
    if (!visibleCollectible(progress, id, car, reward)) continue
    const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === id) ?? reward?.rarity
    if (!rarity) continue
    seen.add(id)
    options.push({ id, label: reward?.label ?? `${car} ${rarity}`, portrait: { car, rarity } })
  }
  return options
}
export function selectedProfileAvatarId(progress: Progress | null | undefined): string | null {
  if (progress?.profileAvatarId !== undefined) return progress.profileAvatarId
  const id = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])?.outfitId
  return id && profileAvatarOptions(progress).some(option => option.id === id) ? id : null
}
export function selectProfileAvatar(progress: Progress | null | undefined): ProfileAvatar | undefined {
  return profileAvatarOptions(progress).find(option => option.id === selectedProfileAvatarId(progress))?.portrait
}
