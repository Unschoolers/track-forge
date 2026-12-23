import { FORGE_PASS, forgeLevel, type ForgeLane, type ForgeProgress, type ForgeReward } from '@/domain/progression/forgePass'
import { seasonSlots } from '@/domain/progression/seasonDefinition'
import { reactionLabel } from '@/domain/progression/reactionLoadout'
import { SLEIGH_SKIN_ID, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { WINTER_DRIVER_LABEL, winterCardReveal } from '@/domain/progression/winterCards'
import { vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { seasonBackgroundUrl } from '@/presentation/seasonBackground'
import { showPublishedFraming, seasonThumbnail } from '@/ui/components/seasonCardScene'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { SeasonPreviews } from './previews'

type Collectible = Exclude<ForgeReward, { kind: 'spin' }>
const sleigh = VEHICLE_SKINS[SLEIGH_SKIN_ID]

export function rewardName(reward: Collectible) {
  if (reward.kind === 'reaction') return reactionLabel(reward.id)
  if (reward.kind === 'sleigh') return sleigh.label
  if (reward.kind === 'background') return reward.title
  return `${reward.rarity} · ${WINTER_DRIVER_LABEL[reward.car]}`
}

function art(reward: Collectible) {
  if (reward.kind === 'reaction') return createRaceReaction(reward.id, true)
  if (reward.kind === 'card') return seasonThumbnail(reward)
  const image = element('img')
  image.alt = ''
  image.loading = 'lazy'
  image.src = reward.kind === 'background' ? seasonBackgroundUrl(reward.artwork) : vehicleSkinUrl(sleigh.car, SLEIGH_SKIN_ID)
  return image
}

function portrait(reward: Extract<Collectible, { kind: 'card' }>) {
  return createRacerPortrait(rewardName(reward), { car: reward.car, rarity: reward.rarity, edition: FORGE_PASS.id })
}

export function rewardLevel(day: number, lane: ForgeLane) {
  return day ? `Level ${day} · ${lane === 'free' ? 'Free' : 'Advanced'}` : 'First activity'
}

export function rewardTile(reward: Collectible, when: string, action: string, open: () => void) {
  const tile = createMenuAction('', action, open)
  tile.dataset.reward = reward.kind
  const visual = element('span', 'season-prize')
  visual.append(art(reward))
  if (reward.kind === 'card') visual.append(portrait(reward))
  tile.append(visual, element('strong', '', rewardName(reward)), element('span', '', when))
  return tile
}

function inspect(reward: Collectible, slot: { day: number; lane: ForgeLane }, state: string, previews: SeasonPreviews) {
  const { day, lane } = slot
  const detail = `${rewardLevel(day, lane)} · ${state}`
  const frame = createModalFrame(rewardName(reward), detail, previews.close, 'season-inspect')
  if (reward.kind === 'card') {
    const reveal = createRewardReveal(winterCardReveal(reward.car, reward.rarity, true), previews.close,
      undefined, true, { fullscreen: false, neutral: false, continueLabel: 'Back to rewards', seasonCard: { season: previews.season, day, lane } })
    showPublishedFraming(reveal, previews.readCardFraming)
    frame.body.append(reveal)
  } else {
    const stage = createUiSurface('div', 'season-feature-art', 'artwork')
    stage.append(art(reward))
    frame.body.append(stage)
    if (reward.kind === 'sleigh') frame.body.append(element('p', '', 'Legendary · Green car'))
  }
  previews.show(frame.overlay)
}

export function rewardGallery(progress: ForgeProgress | undefined, previews: SeasonPreviews) {
  const grid = createUiSurface('section', 'season-gallery', 'dense')
  grid.setAttribute('aria-label', 'Collectible rewards')
  for (const { day, lane, reward } of seasonSlots(previews.season)) {
    if (!reward || reward.kind === 'spin') continue
    const earned = Boolean(progress && day <= forgeLevel(progress) && (day === 0 || previews.advanced || lane === 'free'))
    const when = rewardLevel(day, lane)
    const state = earned ? 'Unlocked' : 'Locked'
    const tile = rewardTile(reward, when, `season-reward-${day}-${lane}`, () => inspect(reward, { day, lane }, state, previews))
    tile.dataset.earned = String(earned)
    tile.append(element('small', '', state))
    grid.append(tile)
  }
  showPublishedFraming(grid, previews.readCardFraming)
  return grid
}
