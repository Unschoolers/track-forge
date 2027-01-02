const iconPaths: Record<string, string> = {
  payments: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20M6 15h5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h1m3 0h1m3 0h1m-9 3h1m3 0h1"/>',
  pin: '<path d="m5 13 4-3 1-6h8l-1 6 2 4-14-1Zm7 1-1 7"/>',
  quick: '<path d="M14 2 4 14h7l-1 8 10-12h-7z"/>',
  overview: '<path d="m3 11 9-8 9 8M5 10v10h5v-6h4v6h5V10"/>',
  refresh: '<path d="M20 10a8 8 0 1 0-.8 6M20 4v6h-6"/>',
  account: '<circle cx="12" cy="7" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  players: '<circle cx="9" cy="8" r="3.25"/><path d="M3.5 20c.5-3.1 2.3-4.7 5.5-4.7s5 1.6 5.5 4.7M16 5.2a3.2 3.2 0 0 1 0 6.1M17 15.5c2.1.6 3.3 2 3.6 4.5"/>',
  races: '<path d="M5 20V4m0 1h14v10H5M5 10h14M12 5v10"/><path d="M5 5h7v5H5zm7 5h7v5h-7z" fill="currentColor" stroke="none"/>',
  migrations: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  health: '<path d="M3 12h4l2-5 4 10 2.3-5H21"/>',
  analytics: '<path d="M4 19V5M4 19h17M7 15l4-4 3 2 6-7"/><circle cx="20" cy="6" r="1"/>',
  moderation: '<path d="M12 3 20 6v5c0 5-3.3 8.3-8 10-4.7-1.7-8-5-8-10V6l8-3Z"/><path d="m8.5 12 2.2 2.2 4.8-5"/>',
  shop: '<path d="M3 5h2l2.5 11h11l2-8H7M9 20h.1M17 20h.1"/>',
  market: '<path d="M4 8h16l-1.5 12h-13L4 8Z"/><path d="M8 8a4 4 0 0 1 8 0M8 12v.1M16 12v.1"/>',
  announcements: '<path d="M4 10v4h3l9 4V6l-9 4H4Z"/><path d="m7 14 1.5 5h3L10 15M19 9a4 4 0 0 1 0 6"/>',
  content: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 14h18M8 3v11m7-6h3M16.5 6.5v3"/>',
  seasons: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-9 2 .9 2.1 2.3.2-1.7 1.5.5 2.2-2-1.2L10 18l.5-2.2-1.7-1.5 2.3-.2z"/>',
  arcade: '<path d="M8 6h8q3 0 4 4l1.5 7q-1 4-4 1l-3-3h-5l-3 3q-3 3-4-1L4 10q1-4 4-4ZM6 11h4m-2-2v4m7-1h.1m2-2h.1"/>',
  cups: '<path d="M7 4h10v4a5 5 0 0 1-10 0V4ZM7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4M12 13v5M8 21h8M9 18h6"/>',
  paint: '<path d="M5 10h14v10H5zM8 10V6h8v4M8 3h8M12 3v3M9 15h6"/>',
  outfits: '<path d="m8 4 4 3 4-3 4 3-2 5-3-1v9H9v-9l-3 1-2-5z"/>',
  cards: '<rect x="7" y="3" width="12" height="16" rx="2"/><path d="M5 7H3v14h12v-2M10 7h6M10 11h6M10 15h3"/>',
  history: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l4 2M3 8V4h4"/>',
  skin: '<path d="m3 15 2-6h14l2 6v4h-3v-2H6v2H3zM7 15h2M15 15h2"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 5V3H3v13h2"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
}

export function adminIcon(id: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const markup = iconPaths[id] ?? '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>'
  const wrapper = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  const parser = new DOMParser()
  const parsed = parser.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml')
  for (const child of Array.from(parsed.documentElement.children)) wrapper.append(document.importNode(child, true))
  svg.append(wrapper)
  return svg
}
