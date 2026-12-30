import type { RaceState } from '@/domain/race/raceState'
import { button, element } from '@/ui/dom'
import { ghostGapTone } from '@/ui/screens/raceHudGap'
import { createPreviewPath, createTrackOutline, previewRouteData } from './trackSummary'

type Route = Pick<RaceState, 'path' | 'reversed'>

export interface SectorRange {
  readonly gate: number
  readonly from: number
  readonly to: number
  readonly delta?: number
}

/** Follow the compiled road in racing order, including a wrap across path index zero. */
function sectorPath({ path, reversed }: Route, { from, to }: SectorRange): string {
  const length = path.points.length
  const step = reversed ? -1 : 1
  const distance = ((to - from) * step + length) % length
  const span = !distance && path.closed ? length : distance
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
export function createSectorMap(route: Route, sectors: readonly SectorRange[]) {
  const map = createTrackOutline(route.path)
  map.classList.add('sector-map')
  const strokes = sectors.map(sector => createPreviewPath(sectorPath(route, sector)))
  const halo = createPreviewPath('')
  halo.classList.add('sector-map-highlight')
  for (const stroke of strokes) stroke.classList.add('sector-map-line')
  const from = marker('sector-start')
  const to = marker('sector-end')
  map.append(halo, ...strokes, from, to)
  function show(lap: readonly SectorRange[], selected: SectorRange) {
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

function sectorName(sector: SectorRange, count: number): string {
  const start = sector.gate === 1 ? 'Start' : `CP ${sector.gate - 1}`
  const end = sector.gate === count ? 'Finish' : `CP ${sector.gate}`
  return `${start} → ${end}`
}

function navigation(label: string, arrow: string, move: () => void) {
  const action = button(arrow, `analysis-${label.toLowerCase()}`, move, 'modal-close')
  action.setAttribute('aria-label', `${label} sector`)
  return action
}

/** Shared course highlight and keyboard/touch navigation. The host owns its timing data. */
export function createSectorNavigation(move: (change: number) => void) {
  const title = element('h4', 'sector-title')
  const section = element('span', 'sector-lap')
  const name = element('strong')
  title.setAttribute('aria-live', 'polite')
  title.append(section, name)
  const controls = element('div', 'sector-nav')
  controls.append(navigation('Previous', '‹', () => move(-1)), title, navigation('Next', '›', () => move(1)))
  function setSection(selected: SectorRange, count: number, lap = 0, laps = 1) {
    name.textContent = sectorName(selected, count)
    section.textContent = laps > 1 ? `Lap ${lap + 1} of ${laps} · Sector ${selected.gate}` : `Sector ${selected.gate} of ${count}`
  }
  return { controls, setSection }
}

export function createSectorPicker(route: Route, sectors: readonly SectorRange[], move: (change: number) => void) {
  const artwork = createSectorMap(route, sectors)
  const { controls, setSection } = createSectorNavigation(move)
  function show(selected: SectorRange, lap = 0, laps = 1, values = sectors) {
    artwork.show(values, selected)
    setSection(selected, sectors.length, lap, laps)
  }
  return { map: artwork.map, controls, show }
}
