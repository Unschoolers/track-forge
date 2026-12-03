import type { Vector2 } from '@/domain/model'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { element } from '@/ui/dom'

/** Render the same sampled centerline used by the race and editor. */
export function createTrackPreview(path: { points: readonly Vector2[]; closed: boolean }, firstPoint?: Vector2, environmentId?: TrackEnvironmentId): SVGSVGElement {
  const { points, closed } = path
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.classList.add('track-preview')
  svg.dataset.environment = normalizeTrackEnvironmentId(environmentId)
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  if (points.length === 0) {
    svg.setAttribute('viewBox', '0 0 100 50')
    if (firstPoint) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
      dot.setAttribute('cx', '50')
      dot.setAttribute('cy', '25')
      dot.setAttribute('r', '2.5')
      dot.setAttribute('fill', 'currentColor')
      svg.append(dot)
    }
    return svg
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const width = Math.max(maxX - minX, 1)
  const height = Math.max(maxY - minY, 1)
  const padding = Math.max(width, height) * 0.1
  svg.setAttribute('viewBox', `${minX - padding} ${minY - padding} ${width + padding * 2} ${height + padding * 2}`)
  const route = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  route.setAttribute('d', `${points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')}${closed ? ' Z' : ''}`)
  route.setAttribute('fill', 'none')
  route.setAttribute('stroke', 'currentColor')
  route.setAttribute('stroke-width', '2.5')
  route.setAttribute('vector-effect', 'non-scaling-stroke')
  route.setAttribute('stroke-linecap', 'round')
  route.setAttribute('stroke-linejoin', 'round')
  // The soft under-stroke gives the line its neon edge without covering the geometry.
  const halo = route.cloneNode(false) as SVGPathElement
  halo.classList.add('track-preview-halo')
  halo.setAttribute('stroke-width', '8')
  route.classList.add('track-preview-route')
  svg.append(halo, route)
  return svg
}

const ENVIRONMENT_NAMES = {
  grass: 'Grass', cityscape: 'City', desert: 'Desert', 'kids-room': "Kids' Room",
} as const

/** Shared track tile typography and author/environment identity. */
export function createTrackCardCopy(name: string, author: string, environmentId?: TrackEnvironmentId): HTMLElement {
  const copy = element('span', 'track-card-copy')
  copy.append(element('strong', 'track-card-name', name))
  const creator = element('span', 'track-card-creator')
  if (environmentId !== undefined) {
    const dot = element('span', 'track-environment-dot')
    dot.dataset.environment = environmentId
    dot.setAttribute('title', ENVIRONMENT_NAMES[environmentId])
    dot.setAttribute('aria-label', `${ENVIRONMENT_NAMES[environmentId]} environment`)
    creator.append(dot)
  }
  creator.append(element('span', 'track-creator-name', author))
  copy.append(creator)
  return copy
}
