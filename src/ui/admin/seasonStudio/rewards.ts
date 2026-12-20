import { FORGE_REWARD_SLOTS, FORGE_PASS, forgeLevel, type ForgeProgress, type ForgeReward } from '@/domain/progression/forgePass'
import { reactionLabel } from '@/domain/progression/reactionLoadout'
import { SLEIGH_SKIN_ID, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { WINTER_DRIVER_LABEL, winterCardReveal } from '@/domain/progression/winterCards'
import { vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { showPublishedFraming, seasonThumbnail } from '@/ui/components/seasonCardScene'
import { framingEditor } from './cardFraming'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { SeasonPreviews } from './previews'

type Collectible = Exclude<ForgeReward, { kind: 'spin' }>
const sleigh = VEHICLE_SKINS[SLEIGH_SKIN_ID]

function name(reward: Collectible) {
  if (reward.kind === 'reaction') return reactionLabel(reward.id)
  if (reward.kind === 'sleigh') return sleigh.label
  return `${reward.rarity} · ${WINTER_DRIVER_LABEL[reward.car]}`
}

function art(reward: Collectible) {
  if (reward.kind === 'reaction') return createRaceReaction(reward.id, true)
  if (reward.kind === 'card') return seasonThumbnail(reward)
  const image = element('img')
  image.alt = ''
  image.loading = 'lazy'
  image.src = vehicleSkinUrl(sleigh.car, SLEIGH_SKIN_ID)
  return image
}

function portrait(reward: Extract<Collectible, { kind: 'card' }>) {
  return createRacerPortrait(name(reward), { car: reward.car, rarity: reward.rarity, edition: FORGE_PASS.id })
}

function inspect(reward: Collectible, detail: string, previews: SeasonPreviews) {
  const frame = createModalFrame(name(reward), detail, previews.close, 'season-inspect')
  if (reward.kind === 'card') {
    const reveal = createRewardReveal(winterCardReveal(reward.car, reward.rarity, true), previews.close,
      undefined, true, { fullscreen: false, neutral: false, continueLabel: 'Back to rewards' })
    const { framing } = previews
    showPublishedFraming(reveal, framing?.read)
    frame.body.append(reveal)
    if (framing) {
      reveal.querySelector('.racer-reveal-actions')?.remove()
      const edit = createMenuAction('Place driver', 'season-place', () => {
        const editor = framingEditor(reward, framing, () => inspect(reward, detail, previews))
        previews.show(editor.element, editor.cancel)
      }, 'primary')
      frame.footer.append(edit)
    }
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
  if (previews.framing) {
    const client = previews.framing
    const background = createMenuAction('Season background', 'season-background', () => {
      const editor = framingEditor({ kind: 'card', car: 'blue', rarity: 'Common' }, client, previews.close, true)
      previews.show(editor.element, editor.cancel)
    })
    background.classList.add('season-background-action')
    grid.append(background)
  }
  for (const { day, lane, reward } of FORGE_REWARD_SLOTS) {
    if (!reward || reward.kind === 'spin') continue
    const earned = Boolean(progress && day <= forgeLevel(progress) && (previews.advanced || lane === 'free'))
    const when = day ? `Level ${day} · ${lane === 'free' ? 'Free' : 'Advanced'}` : 'First activity'
    const state = earned ? 'Unlocked' : 'Locked'
    const tile = createMenuAction('', `season-reward-${day}-${lane}`, () => inspect(reward, `${when} · ${state}`, previews))
    tile.dataset.earned = String(earned)
    tile.dataset.reward = reward.kind
    const visual = element('span', 'season-prize')
    visual.append(art(reward))
    if (reward.kind === 'card') visual.append(portrait(reward))
    tile.append(visual, element('strong', '', name(reward)), element('span', '', when), element('small', '', state))
    grid.append(tile)
  }
  showPublishedFraming(grid, previews.framing?.read)
  return grid
}
