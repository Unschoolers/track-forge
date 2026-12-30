import { objectivePoints } from '@/domain/playground/levels'
import type { Track, Vector2 } from '@/domain/model'
import { coinRadius, targetRadius, type PlaygroundRules } from '@/domain/playground/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import { createTrackPreview } from '@/ui/components/trackSummary'

const SVG_NS = 'http://www.w3.org/2000/svg'
const ART = { minPadding: 160, padding: .055, mark: .026, radar: .03 }
const CENTER = .5

function fitObjectives(svg: SVGSVGElement, points: readonly Vector2[], radar: boolean) {
  const box = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number)
  const [left = 0, top = 0, width = 1, height = 1] = box
  const minX = Math.min(left, ...points.map(p => p.x))
  const minY = Math.min(top, ...points.map(p => p.y))
  const w = Math.max(left + width, ...points.map(p => p.x)) - minX
  const h = Math.max(top + height, ...points.map(p => p.y)) - minY
  const size = Math.max(w, h)
  const pad = Math.max(ART.minPadding, size * ART.padding)
  const unit = Math.max(size, ART.minPadding) * (radar ? ART.radar : ART.mark)
  svg.setAttribute('viewBox', [minX - pad, minY - pad, w + pad + pad, h + pad + pad].join(' '))
  return unit
}

/** Same world coordinates in the objective editor and the driving HUD. */
export function levelMap(path: RoadPath, rules: PlaygroundRules, track: Track, radar = false) {
  const svg = createTrackPreview(path, undefined, track.environmentId)
  svg.classList.remove('track-preview')
  svg.classList.add('play-map')
  svg.removeAttribute('aria-hidden')
  svg.setAttribute('aria-label', radar ? 'Objectives and car position' : 'Course objectives')
  const points = objectivePoints(rules)
  const unit = fitObjectives(svg, points, radar)
  const markers = document.createElementNS(SVG_NS, 'g')
  svg.append(markers)
  if (rules.kind === 'time-bomb') {
    for (const index of resolveRecoveryCheckpoints(path, track.recoveryCheckpoints)) {
      const point = path.points[index]
      if (point) svg.append(dot(point, unit, 'gate'))
    }
  }
  for (const lip of path.roadSurface.jumpLips) svg.append(dot(lip.center, unit, 'ramp'))
  function draw(next: PlaygroundRules, collected?: ReadonlySet<number>) {
    const target = next.kind === 'precision-jump'
    markers.replaceChildren()
    objectivePoints(next).forEach((point, index) => {
      if (collected?.has(index)) return
      const radius = Math.max(unit, target ? targetRadius(point) : coinRadius(point))
      markers.append(dot(point, radius, target ? 'target' : 'coin'))
      if (target) markers.append(dot(point, radius * CENTER, 'center'))
    })
  }
  draw(rules)
  return { svg, unit, draw }
}

export function dot(point: Vector2, radius: number, kind: string) {
  const item = document.createElementNS(SVG_NS, 'circle')
  item.setAttribute('cx', String(point.x))
  item.setAttribute('cy', String(point.y))
  item.setAttribute('r', String(radius))
  item.dataset.play = kind
  return item
}
