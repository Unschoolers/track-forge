const raceIconPaths = {
  drift: 'M6 10V7l2-4h8l2 4v3l-1 2H7z M6 7h12 M8 9.5h1 M15 9.5h1 M7 14c-6 3 7 4 1 8 M16 14c-6 3 7 4 1 8',
  moon: 'M21 14A9 9 0 0 1 10 3a9.2 9.2 0 1 0 11 11Z',
  check: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M8 12l3 3 5-6',
  lock: 'M7 10V7a5 5 0 0 1 10 0v3 M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z M12 14v3',
  bonus: 'M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z',
  classic: 'M4 22V3l3-1 5 3 5-2 3 1v12l-3-1-5 2-5-3-3 1',
  curated: 'M5 4h4v4H5z M15 16h4v4h-4z M7 8v4h10v4',
  custom: 'M12 5v14 M5 12h14',
  weekly: 'M7 3h10v6a5 5 0 0 1-10 0z M7 5H3v3a4 4 0 0 0 4 4 M17 5h4v3a4 4 0 0 1-4 4 M12 14v5 M8 21h8',
  leaderboard: 'M4 20v-7h4v7z M10 20V4h4v16z M16 20v-11h4v11z',
  arcade: 'M8 5.5h8c3 0 4.1 2 4.7 5l1.2 6a2.5 2.5 0 0 1-4.3 2L14.5 15h-5l-3.1 3.5a2.5 2.5 0 0 1-4.3-2l1.2-6c.6-3 1.7-5 4.7-5Z M6 10.5h4 M8 8.5v4 M15 11.5h.1 M17.5 9h.1',
  nearby: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2 20v-2a6 6 0 0 1 12 0v2 M16 5a3 3 0 0 1 0 6 M16 14a5 5 0 0 1 6 5v1',
  completed: 'M3 12a9 9 0 1 0 3-7 M3 4v5h5 M12 7v5l3 2',
  car: 'M3 15v-3l2-2 2-5h10l2 5 2 2v3 M3 15h18v4h-3v-2H6v2H3z M5 10h14',
  timer: 'M9 2h6 M12 2v3 M19 6l2 2 M12 9v5l3 2 M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  ghost: 'M4 20V10a8 8 0 0 1 16 0v10l-4-3-4 3-4-3z M9 10h.01 M15 10h.01',
  home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  back: 'M15 5l-7 7 7 7',
  forward: 'M3 12h17M13 5l7 7-7 7',
  restart: 'M3.5 10A8.65 8.65 0 1 1 5 17 M3.5 3.5V10H10',
} as const

export type RaceIcon = keyof typeof raceIconPaths

export function createRaceIcon(icon: RaceIcon, className: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.classList.add(className)
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.7')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', raceIconPaths[icon])
  svg.append(path)
  return svg
}
