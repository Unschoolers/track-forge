import { sameBackground, type AssetRef } from '@/domain/contentStudio/cardBackground'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { seasonBackgroundUrl } from '@/presentation/seasonBackground'
import { seasonBackgroundDefinition, seasonBackgroundFeature } from '@/domain/progression/seasonBackground'
import { createBackgroundPicker, type ListBackgrounds } from '@/ui/admin/backgroundPicker'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { seasonPromotion } from '@/ui/modals/promotion'
import type { SeasonLibrary } from './library'
import './promoEditor.css'

function welcomeBackground(library: SeasonLibrary) {
  const pinned = library.backgroundReward
  const { definition } = seasonBackgroundFeature(pinned ?? seasonBackgroundDefinition(library.current.definition, library.poster ?? undefined))
  const row = createUiSurface('div', 'season-welcome-background', 'dense')
  const image = element('img')
  image.alt = `${definition.title} welcome background`
  image.src = seasonBackgroundUrl(definition.artwork)
  image.loading = 'lazy'
  const copy = element('div')
  copy.append(element('strong', '', pinned ? 'Free welcome background · Locked' : 'Free welcome background'),
    element('p', 'season-hint', pinned
      ? 'Awarded once to all players on their first online sync during this season. Later poster edits do not change it.'
      : 'The saved startup artwork becomes a permanent welcome collectible when the first player syncs during this season.'))
  row.append(image, copy)
  return row
}

function posterControls(library: SeasonLibrary, changed: () => void, list: ListBackgrounds) {
  const root = createUiSurface('section', 'season-promo-editor', 'dense')
  const fallback = seasonPromotion(library.current.definition)
  const preview = createUiSurface('div', 'promotion-artwork', 'artwork')
  const status = element('p', 'season-hint')
  status.setAttribute('role', 'status')
  const save = createMenuAction('Save image', 'season-save-poster', () => { void submit() }, 'primary')
  let selected = library.poster

  function refresh(value: AssetRef | null) {
    selected = value
    status.textContent = ''
    save.disabled = sameBackground(value ?? undefined, library.poster ?? undefined)
    const image = element('img')
    image.alt = value ? 'Startup image preview' : fallback.artworkAlt
    if (value) image.addEventListener('error', () => {
      if (!preview.contains(image)) return
      status.textContent = 'Could not load this image. Choose another image or the default.'
      save.disabled = true
    })
    image.src = value ? cardBackgroundUrl(value) : fallback.artwork
    if (!value && fallback.theme) image.dataset.theme = fallback.theme
    preview.replaceChildren(image)
  }

  async function submit() {
    save.disabled = true
    status.textContent = 'Saving image…'
    const pending = library.savePoster(selected)
    changed()
    try {
      await pending
      status.textContent = selected ? 'Startup image saved.' : 'Default image restored.'
      const nextReward = welcomeBackground(library)
      reward.replaceWith(nextReward)
      reward = nextReward
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not save image.'
      save.disabled = false
    } finally {
      changed()
    }
  }

  const picker = createBackgroundPicker({
    list, promotion: true, inherit: 'Season default',
    select(value) { refresh(typeof value === 'object' ? value : null) },
  })
  picker.set(selected ?? undefined)
  refresh(selected)
  let reward = welcomeBackground(library)
  root.append(preview, element('p', 'season-hint', 'Publish a 16:9 image in Content Studio → Backgrounds to add it here.'),
    picker.element, save, status, reward)
  return root
}

export function createPromoEditor(library: SeasonLibrary, changed: () => void, list?: ListBackgrounds): HTMLElement {
  const panel = element('details', 'season-promo')
  panel.append(element('summary', '', 'Season Pass startup image'))
  panel.addEventListener('toggle', () => {
    if (panel.open && panel.childElementCount === 1) panel.append(posterControls(library, changed, list ?? (async () => [])))
  })
  return panel
}
