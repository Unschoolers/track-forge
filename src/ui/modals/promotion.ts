import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { PASS_NAME } from '@/domain/gameBrand'
import { FORGE_DAILY_QUESTS, FORGE_PASS } from '@/domain/progression/forgePass'
import { periodIds } from '@/domain/progression/quests'
import { promotionHistory } from '@/infrastructure/storage/promotionHistory'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'
import winterArtwork from '@/assets/seasonal/winter-legends-2026/promo.webp'
import '@/styles/promotion.css'
import '@/styles/winter-flurry.css'

export interface Promotion {
  readonly id: string
  readonly startsAt: number
  readonly endsAt: number
  readonly title: string
  readonly label: string
  readonly artwork: string
  readonly effect?: 'snow'
  readonly theme?: 'blue' | 'red' | 'green' | 'yellow'
  readonly artworkAlt: string
  readonly description: string
  readonly actionLabel: string
}

export const winterPromotion: Promotion = {
  ...FORGE_PASS,
  label: `Free ${PASS_NAME}`,
  artwork: winterArtwork,
  effect: 'snow',
  artworkAlt: 'Four Winter Legends racers with Santa’s Sleigh in the snow.',
  description: `Complete any ${FORGE_DAILY_QUESTS} daily quests or finish a Weekly Cup to earn levels. Unlock Santa’s Sleigh at level ${FORGE_PASS.levels}.`,
  actionLabel: `View ${PASS_NAME}`,
}

/** Published seasons reuse registered car artwork or the Winter poster. */
export function seasonPromotion(season: SeasonDefinition): Promotion {
  if (season.id === winterSeason.id) return winterPromotion
  const art = season.theme === 'winter'
    ? { artwork: winterPromotion.artwork, artworkAlt: winterPromotion.artworkAlt, effect: 'snow' as const }
    : { artwork: titleArtworkByCar[season.theme], artworkAlt: `${season.theme} racer`, theme: season.theme }
  return {
    id: season.id, startsAt: season.startsAt, endsAt: season.endsAt, title: season.title,
    label: `Free ${PASS_NAME}`, ...art,
    description: `Complete any ${FORGE_DAILY_QUESTS} daily quests or finish a Weekly Cup to earn pass levels.`,
    actionLabel: `View ${PASS_NAME}`,
  }
}

export function shouldShowPromotion(campaign: Promotion, owner: string, now: number): boolean {
  if (!owner || !(now >= campaign.startsAt && now < campaign.endsAt)) return false
  return promotionHistory(campaign.id, owner, periodIds(now).daily).eligible
}

type PromotionPreference = ReturnType<typeof promotionHistory>

function promotionPreference(history: PromotionPreference): HTMLElement {
  if (history.eligible) history.save(false)
  const label = element('label', 'promotion-preference')
  const control = element('input')
  control.type = 'checkbox'
  control.dataset.action = 'hide-promotion'
  control.checked = history.hidden
  control.addEventListener('change', () => history.save(control.checked))
  label.append(control, 'Don’t show again')
  return label
}

export function createPromotionModal(campaign: Promotion, ownerOrPreference: string | PromotionPreference, now: number, close: () => void, open: () => void): HTMLElement {
  const today = periodIds(now).daily
  const preference = typeof ownerOrPreference === 'string'
    ? promotionHistory(campaign.id, ownerOrPreference, today)
    : ownerOrPreference
  const remaining = periodIds(campaign.endsAt - 1).daily - today + 1
  const subtitle = `${campaign.label} · ${remaining} ${remaining === 1 ? 'day' : 'days'} left`
  const frame = createModalFrame(campaign.title, subtitle, close, 'promotion-modal', 'dismiss')
  const artwork = createUiSurface('div', 'promotion-artwork', 'artwork')
  if (campaign.effect === 'snow') {
    artwork.dataset.effect = campaign.effect
    artwork.classList.add('winter-flurry')
  }
  const portrait = element('img')
  portrait.alt = campaign.artworkAlt
  portrait.src = campaign.artwork
  if (campaign.theme) artwork.dataset.theme = campaign.theme
  artwork.append(portrait)
  frame.body.append(artwork, element('p', 'promotion-copy', campaign.description))
  frame.footer.append(
    button(campaign.actionLabel, 'open-promotion', open, 'button button-primary'),
    promotionPreference(preference),
  )
  return frame.overlay
}
