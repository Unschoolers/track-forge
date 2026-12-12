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
