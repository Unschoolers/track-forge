import { winterCard } from './winterCards.js'
import { avatarAsset, type AssetRef, type RacerRef } from '../contentStudio/racers.js'
import type { CarId } from '../carId.js'
import { canonicalOutfit, equippedAvatar, outfitCar, podiumOutfit, legendaryOutfit, type OutfitSelection } from './outfits.js'
import { RACER_CARD_RARITIES, racerCardOutfit, racerCardRarity, awardOutfit, type RacerCardAward, type RacerCardRarity } from './racerCards.js'
import type { AvatarReward } from './seasonalFeature.js'

import { STARTER_AVATARS, WINTER_EDITION, type ProfileAvatar } from './profileAvatarIdentity.js'
export { STARTER_AVATARS, isStarterAvatarId, decodeProfileAvatar, type ProfileAvatar } from './profileAvatarIdentity.js'

type Progress = { readonly profileAvatarId?: string | null; readonly ownedOutfits?: readonly string[]; readonly equippedOutfits?: OutfitSelection; readonly avatarRewards?: readonly AvatarReward[]; readonly racerCards?: readonly RacerCardAward[] }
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
    const winter = winterCard(id)
    if (winter) {
      seen.add(id)
      options.push({ id, label: winter.label, portrait: { car, rarity: winter.rarity, edition: WINTER_EDITION } })
      continue
    }
    const reward = progress?.avatarRewards?.find(value => value.outfitId === id)
    if (!visibleCollectible(progress, id, car, reward)) continue
    const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === id) ?? reward?.rarity
    if (!rarity) continue
    seen.add(id)
    options.push({ id, label: reward?.label ?? `${car} ${rarity}`, portrait: { car, rarity } })
  }
  addCustomOptions(progress, options, seen)
  return options
}
type ProfileOption = { id: string; label: string; portrait: ProfileAvatar }
const variantSuffix = { Common: 'common', Rare: 'rare', 'Super Rare': 'super-rare', Legendary: 'legendary' } as const

function uploadedProfileId(ref: RacerRef, tier: RacerCardRarity, selected: AssetRef): string {
  if ('id' in ref.avatar && ref.avatar.id === selected.id && ref.avatar.revision === selected.revision) return `racer:${ref.id}`
  const first = RACER_CARD_RARITIES.find(rarity => {
    const asset = ref.avatarVariants?.[rarity]
    return asset && 'id' in asset && asset.id === selected.id && asset.revision === selected.revision
  }) ?? tier
  return `racer:${ref.id}:${variantSuffix[first]}`
}

function cardProfileOption(card: RacerCardAward): ProfileOption | undefined {
  const ref = card.racerReward
  if (!ref) return undefined
  const tier = racerCardRarity(card.rank, card.entrants)
  const avatar = avatarAsset(ref, tier)
  if ('starterId' in avatar) return { id: avatar.starterId, label: ref.label, portrait: { starterId: avatar.starterId, rarity: 'Common' } }
  if ('car' in avatar) return { id: racerCardOutfit(avatar.car, avatar.rarity), label: `${avatar.car} ${avatar.rarity}`, portrait: { car: avatar.car, rarity: avatar.rarity } }
  return { id: uploadedProfileId(ref, tier, avatar), label: ref.label, portrait: { car: 'blue', rarity: tier, racerReward: ref } }
}

function addCustomOptions(progress: Progress | null | undefined, options: ProfileOption[], seen: Set<string>): void {
  for (const card of [...(progress?.racerCards ?? [])].reverse()) {
    if (!card.revealed || !progress?.ownedOutfits?.includes(awardOutfit(card))) continue
    const option = cardProfileOption(card)
    if (!option || seen.has(option.id)) continue
    seen.add(option.id)
    options.push(option)
  }
}
export function selectedProfileAvatarId(progress: Progress | null | undefined): string | null {
  if (progress?.profileAvatarId !== undefined) return progress.profileAvatarId
  const id = equippedAvatar(progress?.equippedOutfits, progress?.ownedOutfits ?? [])?.outfitId
  const options = profileAvatarOptions(progress)
  if (id && options.some(option => option.id === id)) return id
  const card = progress?.racerCards?.find(value => value.revealed && awardOutfit(value) === id)
  const profileId = card && cardProfileOption(card)?.id
  return profileId && options.some(option => option.id === profileId) ? profileId : null
}
export function selectProfileAvatar(progress: Progress | null | undefined): ProfileAvatar | undefined {
  return profileAvatarOptions(progress).find(option => option.id === selectedProfileAvatarId(progress))?.portrait
}
