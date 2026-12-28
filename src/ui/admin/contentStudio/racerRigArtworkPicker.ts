import { button, createUiSurface, element } from '@/ui/dom'
import { matchesRigArtwork, rigArtworkIdentifiers, type RigArtworkOption } from './racerRigSources'
import { RIG_GALLERY_LABELS, type RigGalleryStatus } from './racerRigGalleryStatus'

function thumbnail(option: RigArtworkOption | undefined) {
  if (!option?.thumbnail) return element('span', 'racer-rig-thumbnail racer-rig-thumbnail--empty', 'Art')
  const image = element('img', 'racer-rig-thumbnail')
  image.src = option.thumbnail
  image.alt = ''
  image.loading = 'lazy'
  return image
}

function statusLabel(status: RigGalleryStatus) {
  const badge = element('span', 'racer-rig-gallery-status', RIG_GALLERY_LABELS[status])
  badge.dataset.rigStatus = status
  return badge
}

export function rigArtworkIdentityNodes(option: RigArtworkOption | undefined): HTMLElement[] {
  const identifiers = rigArtworkIdentifiers(option)
  if (!identifiers.length) return []
  const content = element('span', 'racer-rig-artwork-identifiers')
  content.append(...identifiers.map(label => element('span', '', label)))
  return [content]
}

function artworkDescription(option: RigArtworkOption, status: RigGalleryStatus) {
  return [...rigArtworkIdentifiers(option), RIG_GALLERY_LABELS[status]].join(' · ')
}

function updateTileStatus(tile: HTMLElement, option: RigArtworkOption, status: RigGalleryStatus) {
  tile.querySelector('.racer-rig-gallery-status')?.replaceWith(statusLabel(status))
  tile.setAttribute('aria-label', `${option.label} · ${artworkDescription(option, status)}`)
}

function artworkTile(option: RigArtworkOption, selected: string, status: RigGalleryStatus, choose: (option: RigArtworkOption) => void) {
  const tile = button('', 'racer-rig-artwork-option', () => choose(option), 'tf-menu-action racer-rig-artwork-tile')
  tile.dataset.artworkKey = option.key
  tile.setAttribute('aria-label', `${option.label} · ${artworkDescription(option, status)}`)
  tile.setAttribute('aria-pressed', String(option.key === selected))
  tile.append(statusLabel(status), thumbnail(option), element('span', '', option.detail), ...rigArtworkIdentityNodes(option))
  return tile
}

function renderArtworkGroups(groups: HTMLElement, matches: readonly RigArtworkOption[], selected: string,
  statusFor: (key: string) => RigGalleryStatus, choose: (option: RigArtworkOption) => void) {
  const sections = new Map<string, HTMLElement>()
  for (const option of matches) {
    let grid = sections.get(option.group)
    if (!grid) {
      grid = element('div', 'racer-rig-gallery-grid')
      sections.set(option.group, grid)
    }
    grid.append(artworkTile(option, selected, statusFor(option.key), choose))
  }
  groups.replaceChildren(...[...sections].map(([label, grid]) => {
    const section = createUiSurface('section', 'racer-rig-gallery-section', 'artwork')
    section.append(element('h3', '', label), grid)
    return section
  }))
  if (!matches.length) groups.append(element('p', 'admin-status', 'No matching artwork.'))
}

export function createRigArtworkPicker(choose: (option: RigArtworkOption) => void, onBrowse: (open: boolean) => void) {
  const root = element('div', 'racer-rig-artwork-picker')
  const gallery = createUiSurface('section', 'racer-rig-gallery')
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'
  search.placeholder = 'Search artwork, Art ID or Racer ID'
  search.setAttribute('aria-label', 'Search artwork')
  const groups = element('div', 'racer-rig-gallery-groups')
  let options: readonly RigArtworkOption[] = []
  let selected = ''
  let statuses: ReadonlyMap<string, RigGalleryStatus> = new Map()
  const statusFor = (key: string) => statuses.get(key) ?? 'checking'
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
    const matches = options.filter(item => (!legendaryOnly || item.rarity === 'Legendary') && matchesRigArtwork(item, query))
    renderArtworkGroups(groups, matches, selected, statusFor, choose)
  }
  function renderSummary() {
    const active = options.find(item => item.key === selected)
    const title = element('span', 'racer-rig-artwork-title', active?.label ?? 'Choose artwork')
    const description = element('span', 'racer-rig-artwork-description')
    description.append(title)
    if (active) {
      const status = statusFor(active.key)
      description.append(...rigArtworkIdentityNodes(active), statusLabel(status))
      summary.setAttribute('aria-description', artworkDescription(active, status))
    } else {
      summary.removeAttribute('aria-description')
    }
    summary.replaceChildren(thumbnail(active), description, element('span', 'racer-rig-artwork-change', open ? 'Close' : 'Change'))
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
    setStatuses(value: ReadonlyMap<string, RigGalleryStatus>) {
      statuses = value
      renderSummary()
      // Keep the gallery scroll position and focused artwork when reads finish.
      const lookup = new Map(options.map(option => [option.key, option]))
      for (const tile of groups.querySelectorAll<HTMLElement>('[data-artwork-key]')) {
        const option = lookup.get(tile.dataset.artworkKey ?? '')
        if (option) updateTileStatus(tile, option, statusFor(option.key))
      }
    },
    populate(items: readonly RigArtworkOption[], key: string) {
      options = items
      selected = key
      renderSummary()
      if (open) renderGallery()
    },
  }
}
