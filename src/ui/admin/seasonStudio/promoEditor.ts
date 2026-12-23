import { sameBackground, type AssetRef } from '@/domain/contentStudio/cardBackground'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { createBackgroundPicker, type ListBackgrounds } from '@/ui/admin/backgroundPicker'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { seasonPromotion } from '@/ui/modals/promotion'
import type { SeasonLibrary } from './library'
import './promoEditor.css'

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
  root.append(preview, element('p', 'season-hint', 'Publish a 16:9 image in Content Studio → Backgrounds to add it here.'),
    picker.element, save, status)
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
