import type { RaceCoaching, SectorComparison } from '@/application/race/raceCoaching'
import { ghostGapTone } from '@/ui/screens/raceHudGap'
import { createPreviewPath, createTrackOutline, previewRouteData } from './trackSummary'

type Route = RaceCoaching['route']

/** Follow the compiled road in racing order, including a wrap across path index zero. */
function sectorPath({ path, reversed }: Route, { from, to }: SectorComparison): string {
  const length = path.points.length
  const step = reversed ? -1 : 1
  const span = ((to - from) * step + length) % length
  const samples = []
  for (let offset = 0; offset <= span; offset++) {
    const point = path.points[(from + offset * step + length) % length]
    if (point) samples.push(point)
  }
  return previewRouteData(samples, false)
}

function markerPath(route: Route, index: number): string {
  const point = route.path.points[index]
  return point ? `M ${point.x} ${point.y} h 0` : ''
}

function marker(role: string) {
  const dot = createPreviewPath('')
  dot.classList.add('sector-map-marker', role)
  return dot
}

/** An overview of timing intervals, never a claim about which fork a car took. */
export function createSectorMap(route: Route, sectors: readonly SectorComparison[]) {
  const map = createTrackOutline(route.path)
  map.classList.add('sector-map')
  const strokes = sectors.map(sector => createPreviewPath(sectorPath(route, sector)))
  const halo = createPreviewPath('')
  halo.classList.add('sector-map-highlight')
  for (const stroke of strokes) stroke.classList.add('sector-map-line')
  const from = marker('sector-start')
  const to = marker('sector-end')
  map.append(halo, ...strokes, from, to)
  function show(lap: readonly SectorComparison[], selected: SectorComparison) {
    for (const [i, stroke] of strokes.entries()) {
      stroke.dataset.tone = ghostGapTone(lap[i]?.delta, 'even')
      stroke.classList.toggle('selected', lap[i] === selected)
    }
    const active = strokes[selected.gate - 1]
    if (!active) return
    halo.setAttribute('d', active.getAttribute('d') ?? '')
    // Keep the selection visible over crossings.
    map.insertBefore(halo, from)
    map.insertBefore(active, from)
    from.setAttribute('d', markerPath(route, selected.from))
    to.setAttribute('d', markerPath(route, selected.to))
  }
  return { map, show }
}
