/** Keep the geometry in each icon set and share the decorative SVG attributes. */
export function outlineIcon(
  paths: readonly string[], strokeWidth: string, className?: string, viewBox = '0 0 24 24',
): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', strokeWidth)
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.classList.add(className)
  for (const data of paths) {
    const path = document.createElementNS(svg.namespaceURI, 'path')
    path.setAttribute('d', data)
    svg.append(path)
  }
  return svg
}
