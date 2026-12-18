import { isPaintColor } from '@/domain/progression/carPaint'
import { isCareerReactionId } from '@/domain/progression/careerReactions'
import type { GiftableReward } from '@/domain/progression/gifting'
import type { GiftView } from '@/domain/progression/giftWire'
import { outfitCar } from '@/domain/progression/outfits'
import type { RacerCardRarity } from '@/domain/progression/racerCards'
import { vehicleSkinSelection, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { racerArtwork } from '@/presentation/racerArtwork'
import { SEASONAL_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { element } from '@/ui/dom'

function picture(src: string, label: string): HTMLImageElement {
  const image = element('img', 'gift-artwork')
  image.src = src
  image.alt = label
  image.loading = 'lazy'
  image.width = 96
  image.draggable = false
  return image
}

export function giftArtwork(kind: GiftableReward['kind'], id: string, rarity?: RacerCardRarity): HTMLElement | SVGSVGElement | undefined {
  switch (kind) {
    case 'racer-card':
    case 'avatar': {
      const car = outfitCar(id)
      return car && rarity ? picture(racerArtwork(car, rarity), `${car} · ${rarity}`) : undefined
    }
    case 'vehicle-skin': {
      const skin = vehicleSkinSelection(id)
      return skin ? picture(SEASONAL_VEHICLE_ART[skin].url, VEHICLE_SKINS[skin].label) : undefined
    }
    case 'reaction': return isCareerReactionId(id) ? createRaceReaction(id) : undefined
    case 'paint-can': return isPaintColor(id) ? createSprayCanIcon(id) : undefined
    case 'random-spray-can': return createSprayCanIcon()
  }
}

export function giftReceiptArtwork(gift: GiftView): HTMLElement | SVGSVGElement | undefined {
  switch (gift.rewardKind) {
    case 'avatar':
    case 'racer-card': return giftArtwork(gift.rewardKind, gift.rewardId, gift.reward.rarity)
    case 'vehicle-skin': return giftArtwork(gift.rewardKind, gift.skinId)
    case 'reaction': return giftArtwork(gift.rewardKind, gift.reactionId)
    case 'paint-can': return giftArtwork(gift.rewardKind, gift.color)
    case 'random-spray-can': return giftArtwork(gift.rewardKind, 'random')
  }
}
