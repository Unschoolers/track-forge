import { shopSample } from './shopSample'
import { shopDisplayName } from './shopPreview'
import type { ShopKey } from '@/domain/progression/shopCatalog'
import { isPaintColor } from '@/domain/progression/carPaint'
import { isCareerReactionId } from '@/domain/progression/careerReactions'
import type { GiftableReward } from '@/domain/progression/gifting'
import type { GiftView } from '@/domain/progression/giftWire'
import { outfitCar } from '@/domain/progression/outfits'
import type { RacerCardRarity } from '@/domain/progression/racerCards'
import { vehicleSkinSelection, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { racerArtwork } from '@/presentation/racerArtwork'
import { SEASONAL_VEHICLE_ART, vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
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

export function shopGiftArtwork(key: ShopKey): HTMLElement {
  const holder = element('span', 'gift-artwork')
  holder.style.display = 'inline-block'
  const name = shopDisplayName(key)
  holder.append(picture(vehicleBitmapUrl(key.car), name))
  void shopSample(key).then(({ image, glow }) => {
    image.classList.add('gift-artwork')
    image.style.maxWidth = '100%'
    if (glow) image.style.filter = `drop-shadow(0 0 5px ${glow})`
    holder.replaceChildren(image)
  }, () => {
    holder.append(element('small', '', 'Preview unavailable'))
  })
  return holder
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
    case 'shop-coins': return picture(new URL('../../assets/shop-coin.svg', import.meta.url).href, 'Shop coins')
    case 'shop-cosmetic': return undefined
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
    case 'shop-coins': return giftArtwork('shop-coins', 'coins')
    case 'shop-cosmetic': return shopGiftArtwork(gift.shopKey)
    case 'reaction': return giftArtwork(gift.rewardKind, gift.reactionId)
    case 'paint-can': return giftArtwork(gift.rewardKind, gift.color)
    case 'random-spray-can': return giftArtwork(gift.rewardKind, 'random')
  }
}
