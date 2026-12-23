import type { AppSnapshot } from '@/application/appState'
import { attachAvatarPlacement } from '@/ui/components/avatarStickerEditor'
import { applyHomeBackground, openHomeBackgroundDialog, type HomeBackgroundOptions } from '@/ui/components/homeBackgroundPicker'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { HomeActions } from './homeActions'
import '@/styles/home-background.css'

interface HomeArtworkControls {
  readonly screen: HTMLElement
  readonly stage: HTMLElement
  readonly artwork: HTMLElement
  readonly content: HTMLElement
  readonly chrome: readonly HTMLElement[]
  readonly image: HTMLImageElement | undefined
  readonly state: AppSnapshot
  readonly actions: HomeActions
}

function backgroundOptions(state: AppSnapshot, actions: HomeActions): HomeBackgroundOptions | undefined {
  const quests = state.quests
  if (actions.guest || !actions.selectBackground || quests?.readOnly || quests?.unavailable || !quests?.backgroundAwards?.length)
    return undefined
  return { awards: quests.backgroundAwards, selected: quests.selectedBackgroundSeasonId ?? null, save: actions.selectBackground }
}

export function appendHomeArtworkControls({ screen, stage, artwork, content, chrome, image, state, actions }: HomeArtworkControls): void {
  const quests = state.quests
  const selectedId = quests?.selectedBackgroundSeasonId
  const selected = quests?.backgroundAwards?.find(award => award.seasonId === selectedId)
  applyHomeBackground(artwork, selected)
  const background = backgroundOptions(state, actions)
  const group = element('div', 'home-artwork-actions')
  if (image && actions.placeRacer) {
    const place = attachAvatarPlacement(screen, stage, image, {
      value: state.preferences.avatarPlacements?.home,
      save: actions.placeRacer,
      chrome,
      ...(background ? { background: { ...background, preview: award => applyHomeBackground(artwork, award) } } : {}),
    })
    place.setAttribute('aria-label', 'Place racer')
    place.title = 'Place racer'
    place.classList.add('tf-menu-icon-action')
    place.replaceChildren(createHomeNavigationIcon('editor'))
    group.append(place)
  }
  if (background) {
    const trigger = createMenuAction('Background', 'home-background', () => openHomeBackgroundDialog(screen, artwork, background, trigger))
    group.append(trigger)
  }
  if (group.childElementCount) content.append(group)
}
