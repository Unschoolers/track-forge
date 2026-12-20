import { RACER_CARD_RARITIES } from '@/domain/progression/racerCards'
import { button, createUiSurface, element } from '@/ui/dom'

function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '20')
  svg.setAttribute('height', '20')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(svg.namespaceURI, 'path')
  shape.setAttribute('d', path)
  shape.setAttribute('fill', 'none')
  shape.setAttribute('stroke', 'currentColor')
  shape.setAttribute('stroke-width', '2')
  shape.setAttribute('stroke-linecap', 'round')
  shape.setAttribute('stroke-linejoin', 'round')
  svg.append(shape)
  return svg
}

export function createHomeRemoveButton(remove: () => void, disabled: boolean): HTMLButtonElement {
  const control = button('', 'garage-clear-avatar', remove, 'tf-menu-action collection-home-remove')
  control.classList.add('tf-menu-icon-action')
  control.setAttribute('aria-label', 'Remove from home')
  control.title = 'Remove from home'
  control.disabled = disabled
  control.append(icon('M3 10l9-7 9 7v10h-6v-7H9v7H3z'))
  return control
}

type Category = 'cups' | 'season' | 'other'
const labels: Record<Category, string> = { cups: 'Cups', season: 'Season Pass', other: 'Other' }
const emptyMessages: Record<Category, string> = {
  cups: 'No Cup cards yet. Cards and artwork you earn appear here.',
  season: 'No season pass cards yet. Cards and artwork you earn appear here.',
  other: 'No other artwork yet.',
}

function createCategoryControls(select: (category: Category) => void) {
  const categories = createUiSurface('nav', 'collection-category-bar')
  categories.setAttribute('aria-label', 'Collection categories')
  const categoryButtons = (Object.keys(labels) as Category[]).map(id => {
    const control = button(labels[id], `collection-category-${id}`, () => select(id), 'collection-category-option')
    control.dataset.category = id
    categories.append(control)
    return control
  })
  return { categories, categoryButtons }
}

export function createCollectionFilters() {
  let category: Category = 'cups'
  let initialized = false
  const { categories, categoryButtons } = createCategoryControls(id => {
    category = id
    initialized = true
    apply()
  })
  let selected = 'All'
  let rarityFirst = false
  const bar = createUiSurface('nav', 'collection-filter-bar')
  bar.setAttribute('aria-label', 'Collection filters')
  const options = element('div', 'collection-filter-options')
  const sort = button('', 'collection-sort', () => { rarityFirst = !rarityFirst; apply() }, 'tf-menu-action collection-sort-button')
  sort.classList.add('tf-menu-icon-action')
  sort.append(icon('M3 7h5m4 0h9M3 17h9m4 0h5M12 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0'))
  bar.append(options)
  let gallery: HTMLElement | undefined
  let original: HTMLElement[] = []
  let empty: HTMLElement | undefined
  let optionKey = ''
  function apply(): void {
    if (!gallery) return
    const inCategory = original.filter(node => node.dataset.collectionCategory === category)
    const rarities = [...RACER_CARD_RARITIES].reverse().filter(r => inCategory.some(node => node.dataset.rarity === r))
    if (selected !== 'All' && !rarities.some(tier => tier === selected)) selected = 'All'
    bar.hidden = rarities.length <= 1
    sort.hidden = bar.hidden
    const nextKey = rarities.join(',')
    if (optionKey !== nextKey) {
      optionKey = nextKey
      options.replaceChildren()
      for (const rarity of ['All', ...rarities]) {
        const control = button(rarity, `collection-filter-${rarity}`, () => { selected = rarity; apply() }, 'collection-filter-option')
        control.dataset.rarity = rarity
        options.append(control)
      }
    }
    for (const control of categoryButtons) {
      const id = control.dataset.category
      control.hidden = id === 'other' && !original.some(node => node.dataset.collectionCategory === 'other')
      control.setAttribute('aria-pressed', String(id === category))
    }
    const tiers: readonly string[] = RACER_CARD_RARITIES
    const rank = (node: HTMLElement) => tiers.indexOf(node.dataset.rarity ?? '')
    const ordered = rarityFirst ? [...original].sort((a, b) => rank(b) - rank(a)) : original
    for (const node of ordered) {
      node.hidden = node.dataset.collectionCategory !== category || (selected !== 'All' && node.dataset.rarity !== selected)
      gallery.append(node)
    }
    empty?.remove()
    if (!inCategory.length) {
      empty = element('p', 'garage-racer-status collection-category-empty', emptyMessages[category])
      gallery.append(empty)
    }
    const originalOrder = category === 'season' ? 'Sort by highest level' : 'Sort by newest'
    sort.title = rarityFirst ? originalOrder : 'Sort by highest rarity'
    sort.setAttribute('aria-label', sort.title)
    sort.setAttribute('aria-pressed', String(rarityFirst))
    for (const control of options.querySelectorAll<HTMLButtonElement>('button')) {
      control.setAttribute('aria-pressed', String(control.dataset.rarity === selected))
    }
  }
  function bind(next: HTMLElement): void {
    gallery = next.querySelector<HTMLElement>('.racer-collection') ?? undefined
    empty = undefined
    original = gallery ? [...gallery.children].filter((node): node is HTMLElement => node instanceof HTMLElement && Boolean(node.dataset.collectionCategory)) : []
    if (!initialized && original.length) {
      category = original.some(node => node.dataset.collectionCategory === 'cups') ? 'cups'
        : original.some(node => node.dataset.collectionCategory === 'season') ? 'season' : 'other'
      initialized = true
    }
    if (category === 'other' && !original.some(node => node.dataset.collectionCategory === 'other')) category = 'cups'
    apply()
  }
  return { categories, element: bar, sort, bind }
}
