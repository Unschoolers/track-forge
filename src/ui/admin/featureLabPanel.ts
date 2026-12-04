import { featureLabCatalog } from '@/domain/progression/featureLab'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork } from '@/presentation/racerArtwork'
import { VINTAGE_BITMAP_URL } from '@/presentation/vehicleBitmapArt'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRacerReveal } from '@/ui/components/racerReveal'

const skinArtwork = { 'yellow:vintage': VINTAGE_BITMAP_URL } satisfies Record<VehicleSkinId, string>
export interface SeasonalPreview {
  id: string; title: string; startsAt: number; endsAt: number; activity: string; target: number; outfitId: string
}
export function createFeatureLabPanel(seasonalEvents: readonly SeasonalPreview[]): HTMLElement {
  const catalog = featureLabCatalog()
  const root = element('div', 'admin-list')
  root.append(element('p', 'admin-muted', 'Owner-only simulation. Real inventory, rankings and reward history are never modified.'))
  const skins = createUiSurface('section', 'admin-case', 'dense')
  skins.append(element('h2', '', 'Vehicle previews'))
  for (const skin of catalog.skins) {
    const art = element('img', 'admin-lab-vehicle')
    art.src = skinArtwork[skin.id]
    art.alt = skin.label
    skins.append(element('h3', '', skin.label), art, element('p', '', skin.description),
      element('p', 'admin-muted', 'In the game, sign in with this Google account and open Race setup → Admin Feature Lab to test-drive it.'))
  }
  const cards = createUiSurface('section', 'admin-case', 'dense')
  cards.append(element('h2', '', 'Season 1 racer cards'), element('p', 'admin-muted', 'Cosmetic racer artwork. Rarity and World rank do not change car stats. Legendary: podium; Super Rare: top 5%; Rare: top 25%; Common: other finishers. Higher tiers take priority.'))
  const revealSlot = element('div')
  const grid = element('div', 'admin-lab-grid')
  for (const card of catalog.cards) {
    const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
    tile.dataset.rarity = card.rarity
    const art = element('img', 'racer-collection-art')
    art.src = racerArtwork(card.car, card.rarity)
    art.alt = CAR_SPECS[card.car].name + ' ' + card.rarity
    art.loading = 'lazy'
    const inspect = button('Reveal ' + CAR_SPECS[card.car].name + ' · ' + card.rarity, 'lab-reveal-' + card.id, () => {
      revealSlot.replaceChildren(createRacerReveal(card.car, () => {
        revealSlot.replaceChildren()
        inspect.focus()
      }, { car: card.car, rank: card.rank, entrants: card.entrants, week: PODIUM_CUP_START, revealed: false }, undefined, false, true))
      revealSlot.scrollIntoView?.({ block: 'nearest' })
      revealSlot.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus()
    }, 'tf-menu-action')
    tile.append(art, inspect)
    grid.append(tile)
  }
  cards.append(revealSlot, grid)
  const events = createUiSurface('section', 'admin-case', 'dense')
  events.append(element('h2', '', 'Scheduled events'))
  for (const event of catalog.weeklyEvents) {
    events.append(element('h3', '', event.title + ' · ' + event.date), element('p', '', event.trackIds.join(' · ')))
    if (event.extraReward) events.append(element('p', 'admin-muted', 'Top ' + event.extraReward.topRank + ': ' + event.extraReward.skinId))
  }
  for (const event of seasonalEvents) events.append(element('h3', '', event.title),
    element('p', '', event.activity + ' × ' + event.target + ' → ' + event.outfitId),
    element('p', 'admin-muted', new Date(event.startsAt).toISOString() + ' – ' + new Date(event.endsAt).toISOString()))
  root.append(skins, cards, events)
  return root
}
