import type { DriftRun } from '@/domain/race/driftRun'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { createUiSurface, element } from '@/ui/dom'
import { createHudChrome, type createRaceHudHeader } from './raceHudHeader'
import { setAttributeIfChanged, setHiddenIfChanged, setTextIfChanged } from './raceHudDom'

const ALERT_SECONDS = 5
const START_AND_FINISH = 2

function progressLabel({ progress, course }: DriftRun) {
  if (!progress.inBounds) return 'OFF COURSE'
  if (!progress.attached) return 'RECOVER'
  if (course.closed) return `LAP ${progress.lap}/${course.laps}`
  const total = course.gates.length - START_AND_FINISH
  return progress.gate >= total ? 'FINISH' : `GATE ${progress.gate}/${total}`
}

export const createDriftHeader: typeof createRaceHudHeader = (session, pauseRace) => {
  const { hud, fps, pause, minimap } = createHudChrome(session, pauseRace)
  const position = createUiSurface('div', 'hud-card race-position drift-score', 'live')
  const timing = createUiSurface('div', 'hud-card race-timing', 'live')
  const rank = element('div', 'race-rank')
  const score = element('strong', 'race-position-value')
  const slide = element('div', 'race-lap-line')
  const multiplier = element('span', 'label')
  const pending = element('strong', 'race-lap-value')
  const stage = element('span', 'label')
  const clock = element('strong', 'race-clock')
  rank.append(element('span', 'label', 'POINTS'), score)
  slide.append(multiplier, pending)
  const gap = element('span', 'label')
  gap.dataset.raceGhostGap = ''
  gap.hidden = true
  rank.append(gap)
  position.append(rank, slide)
  timing.append(stage, clock)
  hud.append(position, timing, pause, minimap.element, fps)
  return { element: hud, fps, minimap, renderRacePosition: () => undefined, renderRaceTiming(snapshot) {
    const run = snapshot.setup?.driftTrial?.read()
    if (!run) return
    const nearby = snapshot.setup?.mode === 'nearby'
    const remaining = nearby ? Math.max(0, run.limitTicks * RACE_TICK_SECONDS - snapshot.telemetry.elapsed)
      : (run.limitTicks - run.ticks) * RACE_TICK_SECONDS
    setTextIfChanged(stage, progressLabel(run))
    setTextIfChanged(clock, `${remaining.toFixed(1)} s`)
    setTextIfChanged(score, String(run.score.banked))
    const reference = snapshot.setup?.soloDriftGhost?.scoreAt(snapshot.telemetry.elapsed)
    setHiddenIfChanged(gap, !nearby && reference === undefined)
    if (nearby) {
      const { position, vehicleCount, positionKnown } = snapshot.telemetry
      setTextIfChanged(gap, positionKnown ? `POS ${position}/${vehicleCount}` : 'LIVE')
    } else if (reference !== undefined) renderDriftGap(gap, run.score.banked - reference)
    setTextIfChanged(multiplier, `${run.score.multiplier}×`)
    setTextIfChanged(pending, `+${run.score.pending}`)
    setAttributeIfChanged(clock, 'data-urgent', String(remaining <= ALERT_SECONDS))
  } }
}

function renderDriftGap(gap: HTMLElement, delta: number): void {
  const tone = delta > 0 ? 'ahead' : delta < 0 ? 'behind' : ''
  setAttributeIfChanged(gap, 'data-gap-tone', tone)
  setTextIfChanged(gap, `PB ${delta > 0 ? '+' : ''}${delta}`)
}
