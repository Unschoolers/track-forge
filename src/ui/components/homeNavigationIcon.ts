export type HomeNavigationIconKind = 'discover' | 'editor' | 'garage'

const iconMarkup: Record<HomeNavigationIconKind, string[]> = {
  discover: [
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
    'm15.7 8.3-2.2 5.2-5.2 2.2 2.2-5.2 5.2-2.2Z',
  ],
  editor: [
    'M10 4H7a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-3',
    'M10 14l1-4 7-7 3 3-7 7-4 1Z M16 5l3 3',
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
