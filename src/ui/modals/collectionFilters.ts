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

export function createCollectionFilters() {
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
  function apply(): void {
    if (!gallery) return
    const tiers: readonly string[] = RACER_CARD_RARITIES
    const rank = (node: HTMLElement) => tiers.indexOf(node.dataset.rarity ?? '')
    const ordered = rarityFirst ? [...original].sort((a, b) => rank(b) - rank(a)) : original
    for (const node of ordered) {
      node.hidden = selected !== 'All' && node.dataset.rarity !== selected
      gallery.append(node)
    }
    sort.setAttribute('aria-label', rarityFirst ? 'Sort by newest' : 'Sort by highest rarity')
    sort.title = rarityFirst ? 'Sort by newest' : 'Sort by highest rarity'
    sort.setAttribute('aria-pressed', String(rarityFirst))
    for (const control of options.querySelectorAll<HTMLButtonElement>('button')) {
      control.setAttribute('aria-pressed', String(control.dataset.rarity === selected))
    }
  }
  function bind(next: HTMLElement): void {
    gallery = next.querySelector<HTMLElement>('.racer-collection') ?? undefined
    original = gallery ? [...gallery.children].filter((node): node is HTMLElement => node instanceof HTMLElement) : []
    const rarities = [...RACER_CARD_RARITIES].reverse().filter(r => original.some(node => node.dataset.rarity === r))
    if (selected !== 'All' && !rarities.some(tier => tier === selected)) selected = 'All'
    bar.hidden = rarities.length <= 1
    sort.hidden = bar.hidden
    options.replaceChildren()
    for (const rarity of ['All', ...rarities]) {
      const control = button(rarity, `collection-filter-${rarity}`, () => { selected = rarity; apply() }, 'collection-filter-option')
      control.dataset.rarity = rarity
      options.append(control)
    }
    apply()
  }
  return { element: bar, sort, bind }
}
