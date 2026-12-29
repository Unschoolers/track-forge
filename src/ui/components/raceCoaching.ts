import { safeSector } from '@/application/race/sectorPractice'
import type { TrainingSetupComparison } from '@/application/race/trainingSetupComparison'
import { PLAYER_ATTRIBUTES } from '@/domain/race/playerStatAllocation'
import { TUNING_STAT_LABELS } from './tuningStatPresentation'
import type { RaceCoaching, SectorComparison } from '@/application/race/raceCoaching'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { formatGap, ghostGapTone } from '@/ui/screens/raceHudGap'
import { createSectorMap } from './sectorMap'

const references = { personal: 'Personal ghost', friend: 'Friend ghost', creator: 'Creator ghost', weekly: 'Cup rival' }
type Selection = { readonly lap: number; readonly sector: SectorComparison }

function sectorName(sector: SectorComparison, count: number): string {
  const start = sector.gate === 1 ? 'Start' : `CP ${sector.gate - 1}`
  const end = sector.gate === count ? 'Finish' : `CP ${sector.gate}`
  return `${start} → ${end}`
}

function extremes(laps: RaceCoaching['laps']) {
  let loss: Selection | undefined
  let gain: Selection | undefined
  for (const [lap, sectors] of laps.entries()) {
    for (const sector of sectors) {
      if (sector.delta > (loss?.sector.delta ?? 0)) loss = { lap, sector }
      if (sector.delta < (gain?.sector.delta ?? 0)) gain = { lap, sector }
    }
  }
  return { loss, gain }
}

function highlight(label: string, choice: Selection, select: (choice: Selection) => void) {
  const tone = ghostGapTone(choice.sector.delta)
  const control = button('', `analysis-${tone}`, () => select(choice))
  control.dataset.tone = tone
  control.append(element('span', undefined, label), element('strong', undefined, formatGap(choice.sector.delta)))
  return control
}

function navigation(label: string, arrow: string, move: () => void) {
  const action = button(arrow, `analysis-${label.toLowerCase()}`, move, 'modal-close')
  action.setAttribute('aria-label', `${label} sector`)
  return action
}

function timing(label: string) {
  const group = element('div', 'sector-time')
  const value = element('strong')
  group.append(element('span', undefined, label), value)
  return { group, value }
}

export function createRaceCoaching(coaching: RaceCoaching, practice?: (gate: number) => void): HTMLElement {
  const { laps, route, origin, estimated } = coaching
  const panel = createUiSurface('section', 'race-coaching', 'dense')
  const first = laps[0]
  if (!first?.[0]) return panel
  const count = first.length
  const { gain, loss } = extremes(laps)
  let selected = loss ?? gain ?? { lap: 0, sector: first[0] }
  const { map, show } = createSectorMap(route, first)
  const artwork = createUiSurface('div', 'sector-art', 'artwork')
  const title = element('h4', 'sector-title')
  const lapLabel = element('span', 'sector-lap')
  const name = element('strong')
  title.append(lapLabel, name)
  const controls = element('div', 'sector-nav')
  controls.append(navigation('Previous', '‹', () => step(-1)), title, navigation('Next', '›', () => step(1)))
  const times = element('div', 'sector-times')
  const player = timing('You')
  const rival = timing(references[origin])
  const gap = timing('Difference')
  times.append(player.group, rival.group, gap.group)
  const highlights = element('div', 'sector-highlights')
  if (loss && ghostGapTone(loss.sector.delta)) highlights.append(highlight('Biggest loss', loss, select))
  if (gain && ghostGapTone(gain.sector.delta)) highlights.append(highlight('Best gain', gain, select))
  const details = element('div', 'sector-details')
  const live = element('div', 'sector-comparison')
  live.setAttribute('aria-live', 'polite')
  live.append(controls, times)
  details.append(live, highlights)
  const start = practice && button('Practice sector', 'practice-sector', () => practice(selected.sector.gate), 'button button-primary')
  if (start) details.append(start)
  artwork.append(map)
  panel.append(artwork, details)
  if (estimated) details.append(element('small', 'sector-note', 'Ghost splits estimated from replay.'))
  select(selected)
  return panel

  function step(change: number) {
    const total = laps.length * count
    const index = (selected.lap * count + selected.sector.gate - 1 + change + total) % total
    const lap = Math.floor(index / count)
    const sector = laps[lap]?.[index % count]
    if (sector) select({ lap, sector })
  }

  function select(choice: Selection) {
    const { lap, sector } = choice
    selected = choice
    if (start) start.hidden = !safeSector(route, sector.gate)
    show(laps[lap] ?? [], sector)
    name.textContent = sectorName(sector, count)
    lapLabel.textContent = laps.length > 1 ? `Lap ${lap + 1} of ${laps.length} · Sector ${sector.gate}` : `Sector ${sector.gate} of ${count}`
    player.value.textContent = formatRaceTime(sector.time)
    rival.value.textContent = formatRaceTime(sector.reference)
    gap.value.textContent = formatGap(sector.delta)
    gap.group.dataset.tone = ghostGapTone(sector.delta, 'even')
  }
}

export function appendSetupComparison(body: HTMLElement, details: HTMLElement, comparison: TrainingSetupComparison) {
  const { timeDelta, previousTime, previous, current } = comparison
  const gap = element('strong', undefined, formatGap(timeDelta))
  gap.dataset.tone = ghostGapTone(timeDelta, 'even')
  const line = element('p', 'setup-gap')
  line.append(gap, ' vs previous setup')
  body.append(line)
  const panel = createUiSurface('section', 'setup-comparison', 'dense')
  panel.append(element('h3', 'results-heading', 'Tuning changes'),
    element('p', undefined, `Previous setup · ${formatRaceTime(previousTime)}`))
  for (const attr of PLAYER_ATTRIBUTES) {
    if (previous[attr] === current[attr]) continue
    const row = element('div')
    row.append(element('span', undefined, TUNING_STAT_LABELS[attr]), element('strong', undefined, `${previous[attr]} → ${current[attr]}`))
    panel.append(row)
  }
  details.append(panel)
}
