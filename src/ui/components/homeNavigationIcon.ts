export type HomeNavigationIconKind = 'discover' | 'editor' | 'garage'

const iconMarkup: Record<HomeNavigationIconKind, string[]> = {
  discover: [
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
    'm15.7 8.3-2.2 5.2-5.2 2.2 2.2-5.2 5.2-2.2Z',
  ],
  editor: [
    'M4 5v14 M20 5v14 M4 9h5l6 6h5 M4 15h5l6-6h5',
    'M7 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2 M17 17a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
    'm14 5 5-2 2 2-2 5-5 2 2-5Z M14 5l5 5',
  ],
  garage: [
    'M3 20V9l9-5 9 5v11 M3 10h18',
    'M6 20v-5l1.5-3h9L18 15v5 M6 17h12 M8 20v-2 M16 20v-2',
    'M8 15h.01 M16 15h.01',
  ],
}

export function createHomeNavigationIcon(kind: HomeNavigationIconKind): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(namespace, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.5')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('home-navigation-icon')

  for (const pathData of iconMarkup[kind]) {
    const path = document.createElementNS(namespace, 'path')
    path.setAttribute('d', pathData)
    svg.append(path)
  }

  return svg
}
