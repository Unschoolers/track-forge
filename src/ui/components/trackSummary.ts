import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { SurfaceId, Vector2 } from '@/domain/model'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { element } from '@/ui/dom'

type PreviewPoint = Vector2 & { readonly surface?: SurfaceId }
type PreviewArm = { readonly points: readonly PreviewPoint[]; readonly closed: boolean }
type PreviewPath = PreviewArm & { readonly splits?: readonly { readonly path: PreviewArm }[] }

const PREVIEW_SURFACES: Readonly<Record<SurfaceId, string>> = {
  street: '#17191b',
  dirt: '#95633b',
  ice: '#9bdcf1',
}

export interface TrackSummaryOptions {
  readonly path?: PreviewPath
  readonly firstPoint?: Vector2 | undefined
  readonly environmentId?: TrackEnvironmentId
  readonly title: string
  readonly author: string
  readonly ghostTime?: string
  readonly ghostClass?: string
  readonly authorAction?: HTMLElement
  readonly actions?: readonly HTMLElement[]
}

export const ENVIRONMENT_NAMES = { grass: 'Grass', cityscape: 'City', desert: 'Desert', 'kids-room': "Kids' Room" } as const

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
export function createTrackPreview(path: PreviewPath, firstPoint?: Vector2, environmentId?: TrackEnvironmentId): SVGSVGElement {
  const { points } = path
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
  const arms = previewArms(path)
  svg.setAttribute('viewBox', previewViewBox(arms.flatMap(arm => arm.points)))
  const routes = arms.map(arm => previewRouteData(arm.points, arm.closed))
  svg.append(previewHalo(routes.join(' ')))
  for (const [index, arm] of arms.entries()) {
    for (const run of previewSurfaceRuns(arm.points, arm.closed, routes[index] ?? '')) {
      svg.append(surfacePreviewPath(run))
    }
  }
  return svg
}

function previewArms(path: PreviewPath): readonly PreviewArm[] {
  return [path, ...(path.splits?.map(split => split.path) ?? [])]
}

function previewHalo(data: string): SVGPathElement {
  const halo = createPreviewPath(data)
  halo.classList.add('track-preview-halo')
  halo.setAttribute('stroke-width', '5.5')
  // A light shoulder keeps dark street segments visible on dark screens.
  halo.setAttribute('stroke', '#d5dce2')
  halo.style.setProperty('stroke', '#d5dce2')
  halo.style.setProperty('opacity', '.9')
  halo.style.setProperty('display', 'inline')
  halo.style.setProperty('filter', 'none')
  return halo
}

function surfacePreviewPath(run: { readonly surface: SurfaceId; readonly data: string }): SVGPathElement {
  const route = createPreviewPath(run.data)
  route.classList.add('track-preview-route')
  route.setAttribute('stroke', PREVIEW_SURFACES[run.surface])
  // Screen styles also color the route; keep the surface palette authoritative.
  route.style.setProperty('stroke', PREVIEW_SURFACES[run.surface])
  route.dataset.surface = run.surface
  route.setAttribute('stroke-width', '2.5')
  return route
}

/** Render a single decorative centerline using the same projection as track previews. */
export function createTrackOutline(path: PreviewPath): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
  const arms = previewArms(path)
  svg.setAttribute('viewBox', previewViewBox(arms.flatMap(arm => arm.points)))
  const outline = createPreviewPath(arms.map(arm => previewRouteData(arm.points, arm.closed)).join(' '))
  outline.setAttribute('stroke', 'currentColor')
  outline.setAttribute('stroke-width', '2.5')
  svg.append(outline)
  return svg
}

export function previewRouteData(points: readonly PreviewPoint[], closed: boolean): string {
  return `${points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')}${closed ? ' Z' : ''}`
}

function previewViewBox(points: readonly PreviewPoint[]): string {
  if (!points.length) return '0 0 100 50'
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
  return `${minX - padding} ${minY - padding} ${width + padding * 2} ${height + padding * 2}`
}

export function createPreviewPath(data: string): SVGPathElement {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', data)
  path.setAttribute('fill', 'none')
  path.setAttribute('vector-effect', 'non-scaling-stroke')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  return path
}

/** Each point owns the outgoing segment, including the closing edge. */
function previewSurfaceRuns(points: readonly PreviewPoint[], closed: boolean, routeData: string) {
  const runs: { surface: SurfaceId; data: string }[] = []
  const first = points[0]
  if (first && points.length === 1) return [{ surface: first.surface ?? 'street', data: routeData }]
  const segmentCount = closed ? points.length : points.length - 1
  for (let index = 0; index < segmentCount; index++) {
    const start = points[index]
    const end = points[(index + 1) % points.length]
    if (!start || !end) continue
    const surface = start.surface ?? 'street'
    const last = runs.at(-1)
    const target = `L ${end.x} ${end.y}`
    if (last?.surface === surface) last.data += ` ${target}`
    else runs.push({ surface, data: `M ${start.x} ${start.y} ${target}` })
  }
  // Retain the closed join for a single-surface circuit.
  const only = runs[0]
  if (only && runs.length === 1) only.data = routeData
  return runs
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
