import type { Vector2 } from '@/domain/model'
import type { DriftLinePreview } from '@/domain/race/driftLinePreview'
import { element } from '@/ui/dom'

const NS = 'http://www.w3.org/2000/svg'

function line(points: readonly Vector2[], color: string, width: number, dashed = false) {
  const node = document.createElementNS(NS, 'polyline')
  node.setAttribute('points', points.map(({ x, y }) => `${x},${y}`).join(' '))
  node.setAttribute('stroke', color)
  node.setAttribute('stroke-width', String(width))
  node.setAttribute('stroke-linecap', 'round')
  node.setAttribute('stroke-linejoin', 'round')
  node.setAttribute('fill', 'none')
  if (dashed) node.setAttribute('stroke-dasharray', `${width * 2} ${width * 2}`)
  return node
}

function viewBox({ center, manual, auto, halfWidth }: DriftLinePreview) {
  const points = [...center, ...manual, ...auto]
  const x = points.map(point => point.x)
  const y = points.map(point => point.y)
  const pad = halfWidth * 1.5
  const left = Math.min(...x) - pad
  const top = Math.min(...y) - pad
  return `${left} ${top} ${Math.max(...x) + pad - left} ${Math.max(...y) + pad - top}`
}

export function createDriftCupLineMap(preview: DriftLinePreview) {
  const svg = document.createElementNS(NS, 'svg')
  svg.classList.add('admin-drift-map')
  svg.setAttribute('viewBox', viewBox(preview))
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', 'Replayed best Drift lines on the course: manual solid orange, automatic dashed blue')
  svg.append(line(preview.center, '#46505e', preview.halfWidth * 2))
  const width = preview.halfWidth * 0.12
  if (preview.manual.length) svg.append(line(preview.manual, '#ffad55', width))
  if (preview.auto.length) svg.append(line(preview.auto, '#87dcff', width, true))
  const host = element('div', 'admin-drift-route')
  host.append(svg, element('small', 'admin-muted', 'Replayed best lines · Manual — solid · Automatic — dashed'))
  return host
}
