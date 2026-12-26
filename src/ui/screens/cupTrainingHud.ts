import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import type { createRaceMinimap } from '@/ui/components/raceMinimap'
import { createUiSurface, element } from '@/ui/dom'
import { formatTrainingGap, formatTrainingTime } from '@/ui/format'
import { setAttributeIfChanged, setTextIfChanged } from './raceHudDom'

type HudChrome = {
  readonly hud: HTMLElement
  readonly fps: HTMLElement
  readonly minimap: ReturnType<typeof createRaceMinimap>
  readonly pause: HTMLButtonElement
}

function createStat(label: string, data: string) {
  const row = element('div', 'race-training-stat')
  const value = element('span', 'label', '—')
  value.setAttribute(data, '')
  row.append(element('span', 'label', label), value)
  return { row, value }
}

/** A single live-painted HUD, not a competitive standings or progress meter. */
export function createCupTrainingHud({ hud, fps, minimap, pause }: HudChrome) {
  const panel = createUiSurface('div', 'hud-card race-training', 'live')
  hud.dataset.cupTraining = ''
  const count = element('strong', 'race-position-value', 'LAP 1')
  count.dataset.trainingLap = ''
  const clock = element('strong', 'race-clock', '00:00.000')
  clock.dataset.raceTime = ''
  const current = element('div', 'race-rank')
  current.append(element('span', 'label', 'TRAINING'), count, clock)
  const last = createStat('LAST', 'data-training-last')
  const best = createStat('SESSION BEST', 'data-training-best')
  const gap = createStat('LAST GAP', 'data-training-gap')
  const stats = element('div', 'race-training-stats')
  stats.append(last.row, best.row, gap.row)
  panel.append(current, stats)
  hud.append(panel, pause, minimap.element, fps)

  const renderRaceTiming = (snapshot: RaceSessionSnapshot): void => {
    const { telemetry } = snapshot
    const openRoute = telemetry.routeKind === 'point-to-point'
    setTextIfChanged(count, openRoute ? 'RUN TIME' : `LAP ${telemetry.lap + 1}`)
    setTextIfChanged(clock, formatTrainingTime(openRoute ? telemetry.elapsed : telemetry.currentLapTime))
    setTextIfChanged(last.value, formatTrainingTime(telemetry.lastLapTime))
    setTextIfChanged(best.value, formatTrainingTime(telemetry.bestLapTime))
    setTextIfChanged(gap.value, formatTrainingGap(telemetry.trainingLapGap))
    setAttributeIfChanged(gap.value, 'data-gap-tone', trainingGapTone(telemetry.trainingLapGap))
  }
  return { element: hud, fps, minimap, renderRacePosition: (_snapshot: RaceSessionSnapshot) => undefined, renderRaceTiming }
}

function trainingGapTone(delta: number | null | undefined): string {
  if (delta == null || !Number.isFinite(delta) || delta === 0) return ''
  return delta < 0 ? 'ahead' : 'behind'
}
