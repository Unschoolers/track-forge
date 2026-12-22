export type HomeNavigationIconKind = 'tracks' | 'quests' | 'discover' | 'editor' | 'garage' | 'shop' | 'collection' | 'inbox' | 'options'

const iconMarkup: Record<HomeNavigationIconKind, string[]> = {
  shop: ['M4 8h16l1 13H3L4 8Z', 'M8 10V6a4 4 0 0 1 8 0v4'],
  inbox: ['M3 5h18v14H3z M3 6l9 7 9-7'],
  options: ['M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M10 2h4l.5 3 2 .8 2.5-1.8 2.8 2.8-1.8 2.5.8 2 3 .5v4l-3 .5-.8 2 1.8 2.5-2.8 2.8-2.5-1.8-2 .8-.5 3h-4l-.5-3-2-.8-2.5 1.8-2.8-2.8 1.8-2.5-.8-2-3-.5v-4l3-.5.8-2-1.8-2.5 2.8-2.8 2.5 1.8 2-.8z'],
  tracks: ['M8 6H17a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9', 'M8 6a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z M21 18a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z'],
  quests: ['M3 9h18v4H3z M5 13v8h14v-8 M12 9v12 M12 9C1 9 6 0 10 5l2 4c11 0 6-9 2-4Z'],
  collection: [
    'M5 16H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2',
    'M8 7h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z',
    'm13 10 1.3 3.1 3.4.3-2.6 2.2.8 3.3-2.9-1.7-2.9 1.7.8-3.3-2.6-2.2 3.4-.3Z',
  ],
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

type HomeHeroIconKind = 'race' | 'cup'

const heroMarkup: Record<HomeHeroIconKind, readonly { d: string; fill: string; stroke?: string }[]> = {
  race: [
    { d: 'M10 57 17 7', fill: 'none', stroke: 'currentColor' },
    { d: 'M17 8 57 14 53 42 13 36Z', fill: '#fff2df', stroke: 'currentColor' },
    { d: 'M17 8 27 9.5 25.7 18.8 15.7 17.3Z M37 11 47 12.5 45.7 21.8 35.7 20.3Z M25.7 18.8 35.7 20.3 34.3 29.7 24.3 28.2Z M45.7 21.8 55.7 23.3 54.3 32.7 44.3 31.2Z M14.3 26.7 24.3 28.2 23 37.5 13 36Z M34.3 29.7 44.3 31.2 43 40.5 33 39Z', fill: 'currentColor' },
    { d: 'M17 8 57 14 53 42 13 36Z', fill: 'none', stroke: 'currentColor' },
  ],
  cup: [
    { d: 'M32 3 58 12V33C58 46 47 55 32 62 17 55 6 46 6 33V12Z', fill: 'none', stroke: 'currentColor' },
    { d: 'M21 17H43V29C43 36 38 40 32 40S21 36 21 29Z', fill: 'currentColor' },
    { d: 'M21 21H14V26C14 32 18 35 24 35 M43 21H50V26C50 32 46 35 40 35 M32 40V48 M24 49H40', fill: 'none', stroke: 'currentColor' },
    { d: 'M32 20 34 25 39 25.5 35 29 36 34 32 31 28 34 29 29 25 25.5 30 25Z', fill: 'var(--home-cup-dark, #162332)' },
  ],
}

function createHomeIcon(viewBox: string, className: string, strokeWidth: string): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(namespace, 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', strokeWidth)
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add(className)
  return svg
}

export function createHomeNavigationIcon(kind: HomeNavigationIconKind): SVGSVGElement {
  const box = kind === 'options' ? '-1 0 26 28' : '0 0 24 24'
  const svg = createHomeIcon(box, 'home-navigation-icon', kind === 'options' || kind === 'inbox' ? '1.8' : '1.5')

  for (const pathData of iconMarkup[kind]) {
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('d', pathData)
    svg.append(path)
  }

  return svg
}

export function createHomeHeroIcon(kind: HomeHeroIconKind): SVGSVGElement {
  const svg = createHomeIcon('0 0 64 64', 'home-hero-icon', '2.4')
  for (const shape of heroMarkup[kind]) {
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('d', shape.d)
    path.setAttribute('fill', shape.fill)
    path.setAttribute('stroke', shape.stroke ?? 'none')
    svg.append(path)
  }
  return svg
}
