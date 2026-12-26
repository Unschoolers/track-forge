import { button, createUiSurface, element } from '@/ui/dom'
import type { RigArtworkOption } from './racerRigSources'

function thumbnail(option: RigArtworkOption | undefined) {
  if (!option?.thumbnail) return element('span', 'racer-rig-thumbnail racer-rig-thumbnail--empty', 'Art')
  const image = element('img', 'racer-rig-thumbnail')
  image.src = option.thumbnail
  image.alt = ''
  image.loading = 'lazy'
  return image
}

function artworkTile(option: RigArtworkOption, selected: string, choose: (option: RigArtworkOption) => void) {
  const tile = button('', 'racer-rig-artwork-option', () => choose(option), 'tf-menu-action racer-rig-artwork-tile')
  tile.dataset.artworkKey = option.key
  tile.setAttribute('aria-label', option.label)
  tile.setAttribute('aria-pressed', String(option.key === selected))
  tile.append(thumbnail(option), element('span', '', option.detail))
  return tile
}

export function createRigArtworkPicker(choose: (option: RigArtworkOption) => void, onBrowse: (open: boolean) => void) {
  const root = element('div', 'racer-rig-artwork-picker')
  const gallery = createUiSurface('section', 'racer-rig-gallery')
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'
  search.placeholder = 'Search artwork'
  search.setAttribute('aria-label', 'Search artwork')
  const groups = element('div', 'racer-rig-gallery-groups')
  let options: readonly RigArtworkOption[] = []
  let selected = ''
  let open = false
  let legendaryOnly = true
  const filter = button('Legendary only: On', 'racer-rig-legendary-only', () => {
    legendaryOnly = !legendaryOnly
    filter.setAttribute('aria-pressed', String(legendaryOnly))
    filter.textContent = legendaryOnly ? 'Legendary only: On' : 'Legendary only: Off'
    renderGallery()
  }, 'tf-menu-action racer-rig-legendary-filter')
  filter.setAttribute('aria-pressed', 'true')
  filter.setAttribute('aria-label', 'Legendary only')
  const summary = button('', 'racer-rig-artwork-browser', () => setOpen(!open), 'tf-menu-action racer-rig-artwork-summary')
  summary.setAttribute('aria-label', 'Change artwork')
  gallery.hidden = true
  gallery.append(filter, search, groups)
  root.append(summary, gallery)

  function renderGallery() {
    const query = search.value.trim().toLowerCase()
    const matches = options.filter(item => (!legendaryOnly || item.rarity === 'Legendary') && item.label.toLowerCase().includes(query))
    const sections = new Map<string, HTMLElement>()
    for (const option of matches) {
      let grid = sections.get(option.group)
      if (!grid) {
        grid = element('div', 'racer-rig-gallery-grid')
        sections.set(option.group, grid)
      }
      grid.append(artworkTile(option, selected, choose))
    }
    groups.replaceChildren(...[...sections].map(([label, grid]) => {
      const section = createUiSurface('section', 'racer-rig-gallery-section', 'artwork')
      section.append(element('h3', '', label), grid)
      return section
    }))
    if (!matches.length) groups.append(element('p', 'admin-status', 'No matching artwork.'))
  }
  function renderSummary() {
    const active = options.find(item => item.key === selected)
    const title = element('span', 'racer-rig-artwork-title', active?.label ?? 'Choose artwork')
    summary.replaceChildren(thumbnail(active), title, element('span', 'racer-rig-artwork-change', open ? 'Close' : 'Change'))
    summary.setAttribute('aria-expanded', String(open))
  }
  function setOpen(value: boolean) {
    open = value
    gallery.hidden = !value
    if (open) renderGallery()
    else {
      groups.replaceChildren()
      search.value = ''
    }
    renderSummary()
    onBrowse(value)
  }
  search.addEventListener('input', renderGallery)
  renderSummary()
  return {
    root, setOpen,
    populate(items: readonly RigArtworkOption[], key: string) {
      options = items
      selected = key
      renderSummary()
      if (open) renderGallery()
    },
  }
}
