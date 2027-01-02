export function createSocialMoreIcon(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const icon = document.createElementNS(namespace, 'svg')
  icon.setAttribute('viewBox', '0 0 24 24')
  icon.setAttribute('fill', 'currentColor')
  icon.setAttribute('aria-hidden', 'true')
  icon.classList.add('social-more-icon')
  for (const y of [5, 12, 19]) {
    const dot = document.createElementNS(namespace, 'circle')
    dot.setAttribute('cx', '12')
    dot.setAttribute('cy', String(y))
    dot.setAttribute('r', '1.5')
    icon.append(dot)
  }
  return icon
}

const helmet = 'M2 19v-5a8 8 0 0 1 16 0v5H2Zm15-8H8l2 4h8'
const lines = {
  friends: 'M12.5 7.5a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 1 1 7.5 0ZM2 20v-1.5A4.5 4.5 0 0 1 6.5 14H11a4.5 4.5 0 0 1 4.5 4.5V20M16 4a3.75 3.75 0 0 1 0 7.25M18 14.2a4.5 4.5 0 0 1 4 4.5V20',
  add: `${helmet} M20 2v6m-3-3h6`,
  refresh: 'M21 5v6h-6M3 19v-6h6M4 9a8.5 8.5 0 0 1 16-1l1 3M3 13l1 3a8.5 8.5 0 0 0 16-1',
  challenge: 'M4 22 9 3h14l-3 12H6M2 8h2m-3 4h2',
  nearby: 'M4 5q8-7 16 0M7 8q5-4 10 0M2 19v-4l3-4h14l3 4v4H2Zm0-4h20M5 19v2m14-2v2',
  export: 'M14 3h7v7m0-7L11 13M9 5H6L2 16a3 3 0 0 0 3 4h12l2-6',
  ghost: 'M2 9h5m-6 4h4m-2 4h3m3-2 3-7h7l3 7v4H9v-4Zm1-2h11m-9 3h1m5 0h1',
}

export function createSocialIcon(kind: keyof typeof lines): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.classList.add('social-icon')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const outline = document.createElementNS(ns, 'path')
  outline.setAttribute('d', lines[kind])
  outline.setAttribute('fill', 'none')
  outline.setAttribute('stroke', 'currentColor')
  outline.setAttribute('stroke-width', '1.8')
  outline.setAttribute('stroke-linejoin', 'round')
  outline.setAttribute('stroke-linecap', 'round')
  svg.append(outline)
  if (kind === 'challenge') {
    const checks = document.createElementNS(ns, 'path')
    checks.setAttribute('transform', 'matrix(1 0 -.25 1 9 3)')
    checks.setAttribute('fill', 'currentColor')
    checks.setAttribute('d', 'M0 0h3.5v4H0zm7 0h3.5v4H7zM3.5 4H7v4H3.5zm7 0H14v4h-3.5zM0 8h3.5v4H0zm7 0h3.5v4H7z')
    svg.append(checks)
  }
  return svg
}
