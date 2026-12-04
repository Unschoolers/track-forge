import { seasonalFeatureRegistry, isFeatureLabSkin } from '@/domain/progression/featureLab'
import { visitSeasonalFeature, type SeasonalFeature, type SeasonalFeatureAdapters } from '@/domain/progression/seasonalFeature'
import { advanceSeasonalQuestCount, seasonalQuestRarity } from '@/domain/progression/seasonalQuest'
import { cardRewardReveal, podiumAvatarReveal, seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { racerCardOutfit } from '@/domain/progression/racerCards'
import { outfitCar, qualifiesForPodiumAvatar } from '@/domain/progression/outfits'
import { PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork } from '@/presentation/racerArtwork'
import { VINTAGE_BITMAP_URL } from '@/presentation/vehicleBitmapArt'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import type { QuestEvent } from '@/domain/progression/quests'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRewardReveal } from '@/ui/components/racerReveal'

const skinArtwork = { 'yellow:vintage': VINTAGE_BITMAP_URL } satisfies Record<VehicleSkinId, string>
type Reveal = (reward: RewardReveal, trigger: HTMLButtonElement) => void

function previewCard(car: CarId, feature: SeasonalFeature<'racer-card'>): RewardReveal {
  return cardRewardReveal({ car, ...feature.preview, week: PODIUM_CUP_START, revealed: false }, true)
}

function rewardTile(reward: RewardReveal, id: string, reveal: Reveal): HTMLElement {
  const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
  tile.dataset.rarity = reward.rarity
  const art = element('img', 'racer-collection-art')
  art.src = racerArtwork(reward.car, reward.kind === 'avatar' && reward.artwork === 'podium' ? undefined : reward.rarity)
  art.alt = CAR_SPECS[reward.car].name + ' ' + reward.rarity
  art.loading = 'lazy'
  const inspect = button('Reveal ' + CAR_SPECS[reward.car].name + ' · ' + reward.rarity, id, () => reveal(reward, inspect), 'tf-menu-action')
  tile.append(art, inspect)
  return tile
}

function vehiclePreview(feature: SeasonalFeature<'vehicle-skin'>): HTMLElement {
  if (!isFeatureLabSkin(feature.id)) throw new Error('Missing skin preview adapter: ' + feature.id)
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', feature.definition.label))
  const art = element('img', 'admin-lab-vehicle')
  art.src = skinArtwork[feature.id]
  art.alt = feature.definition.label
  section.append(art, element('p', '', feature.preview.description),
    element('p', 'admin-muted', 'In the game, sign in with this Google account and open Race setup → Admin Feature Lab to test-drive it.'))
  return section
}

function cupPreview(feature: SeasonalFeature<'weekly-cup'>, reveal: Reveal): HTMLElement {
  const event = feature.definition
  const cup = weeklyCup(Date.parse(event.date + 'T00:00:00Z') / 86_400_000)
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', event.title + ' · ' + event.date), element('p', '', cup.trackIds.join(' · ')))
  if (cup.extraReward) section.append(element('p', 'admin-muted', 'Top ' + cup.extraReward.topRank + ': ' + cup.extraReward.skinId))
  const result = element('p', 'modal-subtitle')
  const ranks = [1, 4, 6, 26]
  for (const rank of ranks) {
    const control = button('Simulate #' + rank, 'lab-cup-' + feature.id + '-' + rank, () => {
      const card = cardRewardReveal({ car: cup.car, week: cup.week, rank, entrants: 100, revealed: false }, true)
      const skin = cup.extraReward && qualifiesForPodiumAvatar(rank) && rank <= cup.extraReward.topRank ? cup.extraReward.skinId : undefined
      result.textContent = card.rarity + ' card' + (qualifiesForPodiumAvatar(rank) ? ' · Podium avatar' : '') + (skin ? ' · ' + skin : '')
      reveal(card, control)
    }, 'tf-menu-action')
    section.append(control)
  }
  section.append(result)
  return section
}

function questPreview(feature: SeasonalFeature<'seasonal-quest'>, reveal: Reveal): HTMLElement {
  const event = feature.definition
  const section = createUiSurface('section', 'admin-case', 'dense')
  const car = outfitCar(event.outfitId)
  if (!car) throw new Error('Invalid seasonal avatar: ' + event.outfitId)
  let count = 0
  const status = element('p', 'modal-subtitle')
  const activity: QuestEvent = event.activity === 'build' ? { kind: 'build', trackId: 'preview' } : { kind: 'race', activities: [event.activity] }
  const update = () => {
    status.textContent = count + ' / ' + event.target + (count === event.target ? ' · Simulated reward ready' : '')
    step.disabled = count === event.target
    inspect.disabled = count !== event.target
  }
  const step = button('Simulate activity', 'lab-quest-step-' + event.id, () => {
    count = advanceSeasonalQuestCount(event, count, event.startsAt, activity)
    update()
  }, 'tf-menu-action')
  const inspect = button('Reveal avatar', 'lab-quest-reveal-' + event.id, () => {
    reveal(seasonalAvatarReveal(car, event.outfitId, event.title, seasonalQuestRarity(event), false, true), inspect)
  }, 'tf-menu-action')
  const reset = button('Reset simulation', 'lab-quest-reset-' + event.id, () => { count = 0; update() }, 'tf-menu-action')
  section.append(element('h3', '', event.title),
    element('p', '', event.activity + ' × ' + event.target + ' → ' + event.outfitId),
    element('p', 'admin-muted', new Date(event.startsAt).toISOString() + ' – ' + new Date(event.endsAt).toISOString()),
    status, step, inspect, reset)
  update()
  return section
}

/** The exhaustive adapter map is checked by TypeScript whenever a seasonal kind is added. */
function previewAdapters(reveal: Reveal): SeasonalFeatureAdapters<HTMLElement> {
  return {
    'vehicle-skin': vehiclePreview,
    'racer-card': feature => {
      const grid = element('div', 'admin-lab-grid')
      for (const car of CAR_IDS) grid.append(rewardTile(previewCard(car, feature), 'lab-reveal-' + racerCardOutfit(car, feature.definition.rarity), reveal))
      return grid
    },
    'podium-avatar': feature => {
      const section = createUiSurface('section', 'admin-case', 'dense')
      section.append(element('h3', '', 'Podium avatars'), element('p', '', feature.preview.description))
      const grid = element('div', 'admin-lab-grid')
      for (const car of CAR_IDS) grid.append(rewardTile(podiumAvatarReveal(car, false, true), 'lab-avatar-' + car, reveal))
      section.append(grid)
      return section
    },
    'weekly-cup': feature => cupPreview(feature, reveal),
    'seasonal-quest': feature => questPreview(feature, reveal),
  }
}

export function createFeatureLabPanel(quests: readonly SeasonalFeature<'seasonal-quest'>[]): HTMLElement {
  const root = element('div', 'admin-list')
  root.append(element('p', 'admin-muted', 'Owner-only simulation. Real inventory, rankings and reward history are never modified.'))
  const revealSlot = element('div')
  const content = element('div', 'admin-list')
  const reveal: Reveal = (reward, trigger) => {
    revealSlot.replaceChildren(createRewardReveal(reward, () => {
      revealSlot.replaceChildren()
      content.hidden = false
      trigger.focus()
    }))
    content.hidden = true
    revealSlot.scrollIntoView?.({ block: 'nearest' })
    revealSlot.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus()
  }
  const adapters = previewAdapters(reveal)
  for (const feature of seasonalFeatureRegistry(quests)) {
    const section = visitSeasonalFeature(feature, adapters)
    section.dataset.seasonalFeature = feature.kind + ':' + feature.id
    content.append(section)
  }
  root.append(revealSlot, content)
  return root
}
