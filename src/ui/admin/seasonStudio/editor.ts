import type { CarId } from '@/domain/carId'
import { FORGE_PASS, FORGE_REWARD_SLOTS, type ForgeReward } from '@/domain/progression/forgePass'
import { seasonThumbnail, showPublishedFraming } from '@/ui/components/seasonCardScene'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { previewDialog } from '../previewDialog'
import { framingEditor, type FramingClient } from './cardFraming'
import { rewardLevel, rewardTile } from './rewards'

type PassCard = Extract<ForgeReward, { kind: 'card' }>

/** Content Studio edits one racer. Season Studio shows all cards in pass order. */
export function createSeasonCards(client: FramingClient, car?: CarId) {
  const grid = createUiSurface('div', car ? 'racer-winter-cards' : 'season-gallery', 'dense')
  const dialog = previewDialog(refresh, `${FORGE_PASS.title} artwork`)
  function edit(reward: PassCard, backgroundOnly = false) {
    const editor = framingEditor(reward, client, dialog.close, backgroundOnly)
    dialog.show(editor.element, editor.cancel)
  }
  function refresh() {
    const focused = grid.querySelector<HTMLElement>(':focus')?.dataset.action
    grid.replaceChildren()
    for (const { reward, day, lane } of FORGE_REWARD_SLOTS) {
      if (reward?.kind !== 'card' || (car && reward.car !== car)) continue
      const open = () => edit(reward)
      if (car) {
        const tile = createMenuAction('', `racer-winter-${reward.rarity.toLowerCase()}`, open)
        tile.append(seasonThumbnail(reward), element('strong', '', reward.rarity))
        grid.append(tile)
      } else {
        grid.append(rewardTile(reward, rewardLevel(day, lane), `season-edit-${day}-${lane}`, open))
      }
    }
    showPublishedFraming(grid, client.read)
    if (focused) grid.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus({ preventScroll: true })
  }
  const background = createMenuAction('Season background', car ? 'racer-winter-background' : 'season-background',
    () => edit({ kind: 'card', car: car ?? 'blue', rarity: 'Common' }, true))
  return { grid, background, refresh, dispose: dialog.suspend }
}

export function createSeasonEditor(client: FramingClient) {
  const root = createUiSurface('section', 'season-editor', 'dense')
  const cards = createSeasonCards(client)
  const heading = element('div', 'season-row')
  heading.append(element('h3', '', 'Winter Legends cards'), cards.background)
  cards.grid.setAttribute('aria-label', 'Edit season cards')
  root.append(heading, element('p', 'season-hint', 'Tap a card to position its driver or change its background. Published edits apply to all players.'), cards.grid)
  return { element: root, refresh: cards.refresh, suspend: cards.dispose }
}
