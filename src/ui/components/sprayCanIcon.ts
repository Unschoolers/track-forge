import { PAINT_IDS, PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'

export function createSprayCanIcon(color?: PaintColor): SVGSVGElement | HTMLElement {
  if (color) {
    // The legacy cyan/lime IDs keep their ownership; their displayed colors are swapped.
    const atlasColor = color === 'cyan' ? 'lime' : color === 'lime' ? 'cyan' : color
    const index = PAINT_IDS.indexOf(atlasColor)
    const icon = document.createElement('span')
    icon.className = 'quest-can-icon paint-can-sprite'
    icon.dataset.paintColor = color
    icon.style.setProperty('--can-x', `${index % 4 * 100 / 3}%`)
    icon.style.setProperty('--can-y', `${Math.floor(index / 4) * 100 / 3}%`)
    icon.style.setProperty('--can-color', PAINT_COLORS[color].swatch)
    icon.setAttribute('aria-hidden', 'true')
    return icon
  }
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 28')
  svg.setAttribute('aria-hidden', 'true')
  svg.classList.add('quest-can-icon')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', 'M9 3h6v4H9z M7 8h10l2 4v12a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V12z M5 16h14 M5 21h14 M18 4h2 M22 2v4')
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '1.8')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  return svg
}
