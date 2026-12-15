import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Vector2 } from '@/domain/model'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { element } from '@/ui/dom'

export interface TrackSummaryOptions {
  readonly path?: { readonly points: readonly Vector2[]; readonly closed: boolean }
  readonly firstPoint?: Vector2 | undefined
  readonly environmentId?: TrackEnvironmentId
  readonly title: string
  readonly author: string
  readonly ghostTime?: string
  readonly ghostClass?: string
  readonly authorAction?: HTMLElement
  readonly actions?: readonly HTMLElement[]
}

const ENVIRONMENT_NAMES = { grass: 'Grass', cityscape: 'City', desert: 'Desert', 'kids-room': "Kids' Room" } as const

/** Shared route, title, author and optional ghost summary; callers own their screen actions. */
export interface TrackSummaryParts {
  readonly preview: Element
  readonly copy: HTMLElement
  readonly actions?: HTMLElement
}

export function createTrackSummary(options: TrackSummaryOptions): TrackSummaryParts {
  const preview = options.path
    ? createTrackPreview(options.path, options.firstPoint, options.environmentId)
    : element('span', 'track-preview market-preview-unavailable', 'Preview unavailable')
  const copy = createTrackCardCopy(options.title, options.author, options.environmentId, options.authorAction)
  if (options.ghostTime) {
    const ghost = element('span', `track-summary-ghost${options.ghostClass ? ` ${options.ghostClass}` : ''}`, options.ghostTime)
    copy.append(ghost)
  }
  if (options.actions?.length) {
    const actions = element('span', 'track-summary-actions')
    actions.setAttribute('role', 'group')
    actions.setAttribute('aria-label', `Actions for ${options.title}`)
    actions.append(...options.actions)
    return { preview, copy, actions }
  }
  return { preview, copy }
}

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
  const halo = route.cloneNode(false) as SVGPathElement
  halo.classList.add('track-preview-halo')
  halo.setAttribute('stroke-width', '8')
  route.classList.add('track-preview-route')
  svg.append(halo, route)
  return svg
}

/** Shared track tile typography and author/environment identity. */
export function createTrackCardCopy(name: string, author: string, environmentId?: TrackEnvironmentId, authorAction?: HTMLElement): HTMLElement {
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
  const authorLabel = element('span', 'track-creator-name', author)
  authorLabel.setAttribute('aria-label', `Created by ${author}`)
  authorLabel.title = author
  creator.append(authorAction ?? authorLabel)
  copy.append(creator)
  return copy
}

export function appendTrackMarker(overview: SVGSVGElement, geometry: TrackGeometry, position: Vector2, label: string, kind: string): void {
  const { x, y } = position
  const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
  circle.setAttribute('cx', String(x))
  circle.setAttribute('cy', String(y))
  circle.setAttribute('r', String(Math.max(geometry.path.totalLength * .004, 2)))
  circle.setAttribute('class', `race-overview-marker ${kind}`)
  const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
  title.textContent = label
  circle.append(title)
  overview.append(circle)
}
