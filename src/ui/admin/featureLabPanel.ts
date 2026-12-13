import { CAR_PALETTE, PAINT_COLORS, PAINT_RARITIES, paintDropRate } from '@/domain/progression/carPaint'
import { seasonalFeatureRegistry, isFeatureLabSkin } from '@/domain/progression/featureLab'
import { visitSeasonalFeature, type SeasonalFeature, type SeasonalFeatureAdapters } from '@/domain/progression/seasonalFeature'
import { advanceSeasonalQuestCount, seasonalAvatarReward } from '@/domain/progression/seasonalQuest'
import { cardRewardReveal, podiumAvatarReveal, seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { racerCardOutfit } from '@/domain/progression/racerCards'
import { weeklyPlacementReward } from '@/domain/progression/weeklyPlacementReward'
import { PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { SEASONAL_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import type { QuestEvent } from '@/domain/progression/quests'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRewardReveal } from '@/ui/components/racerReveal'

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
  const portrait = createRacerPortrait(CAR_SPECS[reward.car].name, { car: reward.car, rarity: reward.kind === 'avatar' && reward.artwork === 'podium' ? 'Common' : reward.rarity })
  portrait.setAttribute('title', 'Leaderboard portrait')
  tile.append(art, portrait, inspect)
  return tile
}

function vehiclePreview(feature: SeasonalFeature<'vehicle-skin'>): HTMLElement {
  if (!isFeatureLabSkin(feature.id)) throw new Error('Missing skin preview adapter: ' + feature.id)
  const section = createUiSurface('section', 'admin-case', 'dense')
  const row = element('div', 'admin-lab-vehicle-row')
  const info = element('div')
  info.append(element('h3', '', feature.definition.label), element('p', '', feature.preview.description))
  const art = element('img', 'admin-lab-vehicle')
  art.src = SEASONAL_VEHICLE_ART[feature.id].url
  art.alt = feature.definition.label
  row.append(art, info)
  const details = element('details')
  details.append(element('summary', '', 'How to test-drive'), element('p', 'admin-muted', 'In the game, sign in with this Google account and open Race setup → Admin Feature Lab.'))
  section.append(row, details)
  return section
}

function liveChallengePreview(feature: SeasonalFeature<'live-challenge'>): HTMLElement {
  const challenge = feature.definition
  const car = challenge.car === null ? 'Any car' : CAR_SPECS[challenge.car].name
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(
    element('h3', '', car + ' live challenge'),
    element('p', '', (challenge.objective === 'win' ? 'Win ' : 'Finish ') + challenge.target + ' races in ' + challenge.durationHours + ' hours'),
    element('p', '', 'Reward: ' + challenge.rewardCount + ' ' + PAINT_COLORS[challenge.rewardColor].label + ' paint'),
    element('p', 'admin-muted', 'Read-only preview · no progress or reward is recorded.'),
  )
  return section
}

function cupPreview(feature: SeasonalFeature<'weekly-cup'>, reveal: Reveal): HTMLElement {
  const event = feature.definition
  const cup = weeklyCup(Date.parse(event.date + 'T00:00:00Z') / 86_400_000)
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', event.title + ' · ' + event.date), element('p', '', cup.trackIds.join(' · ')))
  if (cup.extraReward) section.append(element('p', 'admin-muted', 'Top ' + cup.extraReward.topRank + ': ' + cup.extraReward.skinId))
  const result = element('p', 'modal-subtitle')
  result.setAttribute('role', 'status')
  const controls = element('div', 'admin-actions')
  const ranks = [1, 4, 6, 26]
  for (const rank of ranks) {
    const control = button('Simulate #' + rank, 'lab-cup-' + feature.id + '-' + rank, () => {
      const reward = weeklyPlacementReward(cup.week, rank, 100)
      const card = cardRewardReveal(reward.award, true)
      result.textContent = card.rarity + ' card' + (reward.podiumOutfitId ? ' · Podium avatar' : '') + (reward.skinId ? ' · ' + reward.skinId : '')
      reveal(card, control)
    }, 'tf-menu-action')
    controls.append(control)
  }
  section.append(controls, result)
  return section
}

function questPreview(feature: SeasonalFeature<'seasonal-quest'>, reveal: Reveal): HTMLElement {
  const event = feature.definition
  const section = createUiSurface('section', 'admin-case', 'dense')
  let count = 0
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const progress = element('progress', 'admin-quest-progress')
  progress.max = event.target
  progress.setAttribute('aria-label', 'Simulated quest progress')
  const activity: QuestEvent = event.activity === 'build' ? { kind: 'build', trackId: 'preview' } : { kind: 'race', activities: [event.activity] }
  const update = () => {
    progress.value = count
    status.textContent = count + ' / ' + event.target + (count === event.target ? ' · Simulated reward ready' : '')
    step.disabled = count === event.target
    inspect.disabled = count !== event.target
  }
  const step = button('Simulate activity', 'lab-quest-step-' + event.id, () => {
    count = advanceSeasonalQuestCount(event, count, event.startsAt, activity)
    update()
  }, 'tf-menu-action')
  const inspect = button('Reveal avatar', 'lab-quest-reveal-' + event.id, () => {
    reveal(seasonalAvatarReveal(seasonalAvatarReward(event), false, true), inspect)
  }, 'tf-menu-action')
  const reset = button('Reset simulation', 'lab-quest-reset-' + event.id, () => { count = 0; update() }, 'tf-menu-action')
  section.append(element('h3', '', event.title),
    element('p', '', event.activity + ' × ' + event.target + ' → ' + event.outfitId),
    element('p', 'admin-muted', new Date(event.startsAt).toISOString() + ' – ' + new Date(event.endsAt).toISOString()),
    status, progress)
  const controls = element('div', 'admin-actions')
  controls.append(step, inspect, reset)
  section.append(controls)
  update()
  return section
}

function rotationPreview(feature: SeasonalFeature<'weekly-rotation'>): HTMLElement {
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', 'Weekly Cup rotation'))
  const result = element('p', 'modal-subtitle')
  let week = feature.definition.startWeek
  const render = () => {
    const cup = weeklyCup(week)
    result.textContent = new Date(cup.startsAt).toISOString().slice(0, 10) + ' · ' + cup.title +
      ' · ' + CAR_SPECS[cup.car].name + ' · ' + cup.trackIds.join(' · ')
  }
  const next = button('Next week', 'lab-rotation-next', () => { week += 7; render() }, 'tf-menu-action')
  const reset = button('Reset week', 'lab-rotation-reset', () => { week = feature.definition.startWeek; render() }, 'tf-menu-action')
  const controls = element('div', 'admin-actions')
  controls.append(next, reset)
  section.append(result, controls)
  render()
  return section
}

function paintBoostPreview(feature: SeasonalFeature<'paint-boost'>): HTMLElement {
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', 'Weekly paint drop boost'))
  const controls = element('div', 'admin-actions')
  const result = element('div')
  const choices = CAR_IDS.map(car => {
    const control = button(CAR_SPECS[car].name, 'lab-boost-' + car, () => render(car), 'tf-menu-action')
    controls.append(control)
    return { car, control }
  })
  const render = (featured: CarId) => {
    for (const choice of choices) choice.control.setAttribute('aria-pressed', String(choice.car === featured))
    result.replaceChildren()
    for (const car of CAR_IDS) {
      const heading = element('h4', '', CAR_SPECS[car].name + (car === featured ? ' · Featured' : ''))
      const table = element('table', 'admin-lab-rates')
      table.setAttribute('aria-label', CAR_SPECS[car].name + ' paint drop rates')
      const header = table.createTHead().insertRow()
      for (const label of ['Rarity', 'Chance', 'Distribution']) header.append(element('th', '', label))
      const rows = table.createTBody()
      CAR_PALETTE[car].forEach((paint, index) => {
        const rate = paintDropRate(car, paint, featured)
        const rarity = PAINT_RARITIES[index]
        if (rate === undefined || rarity === undefined) throw new Error('Invalid paint preview definition: ' + paint)
        const row = rows.insertRow()
        const bar = element('progress')
        bar.max = 100
        bar.value = rate
        bar.setAttribute('aria-label', rarity + ' drop chance')
        row.append(element('th', '', rarity), element('td', '', rate + '%'))
        row.insertCell().append(bar)
      })
      result.append(heading, table)
    }
  }
  section.append(controls, element('p', 'admin-muted', 'Normal: ' + feature.definition.normal.join('/') + '% · Featured: ' + feature.definition.featured.join('/') + '%'), result)
  render(CAR_IDS[0])
  return section
}

/** The exhaustive adapter map is checked by TypeScript whenever a seasonal kind is added. */
function previewAdapters(reveal: Reveal): SeasonalFeatureAdapters<HTMLElement> {
  return {
    'vehicle-skin': vehiclePreview,
    'racer-card': feature => {
      const section = createUiSurface('section', 'admin-lab-feature', 'artwork')
      section.append(element('h3', '', feature.definition.rarity + ' racer cards'))
      const grid = element('div', 'admin-lab-grid')
      for (const car of CAR_IDS) grid.append(rewardTile(previewCard(car, feature), 'lab-reveal-' + racerCardOutfit(car, feature.definition.rarity), reveal))
      section.append(grid)
      return section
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
    'live-challenge': liveChallengePreview,
    'weekly-rotation': rotationPreview,
    'paint-boost': paintBoostPreview,
    'seasonal-quest': feature => questPreview(feature, reveal),
  }
}

type LabCategory = 'Cosmetics' | 'Events' | 'Economy'
const labCategories: Record<SeasonalFeature['kind'], LabCategory> = {
  'vehicle-skin': 'Cosmetics', 'racer-card': 'Cosmetics', 'podium-avatar': 'Cosmetics',
  'weekly-cup': 'Events', 'weekly-rotation': 'Events', 'seasonal-quest': 'Events', 'live-challenge': 'Events', 'paint-boost': 'Economy',
}

export function createFeatureLabPanel(quests: readonly SeasonalFeature<'seasonal-quest'>[]): HTMLElement {
  const root = element('div', 'admin-list')
  const categoryNav = createUiSurface('nav', 'admin-category')
  categoryNav.setAttribute('aria-label', 'Feature Lab categories')
  root.append(categoryNav, element('p', 'admin-muted admin-lab-intro', 'Preview rewards and events without changing inventory, rankings or reward history.'))
  const revealSlot = element('div')
  const content = element('div', 'admin-list')
  const reveal: Reveal = (reward, trigger) => {
    revealSlot.replaceChildren(createRewardReveal(reward, () => {
      revealSlot.replaceChildren()
      content.hidden = false
      categoryNav.hidden = false
      trigger.focus()
    }))
    content.hidden = true
    categoryNav.hidden = true
    revealSlot.scrollIntoView?.({ block: 'nearest' })
    revealSlot.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.focus()
  }
  const adapters = previewAdapters(reveal)
  for (const feature of seasonalFeatureRegistry(quests)) {
    const section = visitSeasonalFeature(feature, adapters)
    section.dataset.seasonalFeature = feature.kind + ':' + feature.id
    section.dataset.labCategory = labCategories[feature.kind]
    content.append(section)
  }
  const categories = (['Cosmetics', 'Events', 'Economy'] as const).map(category => {
    const control = button(category, 'lab-category-' + category.toLowerCase(), () => select(category), 'tf-menu-action')
    categoryNav.append(control)
    return { category, control }
  })
  function select(category: LabCategory) {
    for (const entry of categories) entry.control.setAttribute('aria-pressed', String(entry.category === category))
    for (const section of content.querySelectorAll<HTMLElement>('[data-lab-category]')) {
      section.hidden = section.dataset.labCategory !== category
    }
  }
  select('Cosmetics')
  root.append(revealSlot, content)
  return root
}
