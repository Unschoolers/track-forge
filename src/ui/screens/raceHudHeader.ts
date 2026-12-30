import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { button, createUiSurface, element } from '@/ui/dom'
import { editorIcon } from '@/ui/editor/editorIcons'
import { formatRaceTime } from '@/ui/format'
import { createRaceMinimap } from '@/ui/components/raceMinimap'
import { createRaceHudGap, ghostGapTone } from './raceHudGap'
import { createTrainingStats } from './cupTrainingHud'
import { raceActionButton, setTextIfChanged, setHiddenIfChanged, setAttributeIfChanged } from './raceHudDom'

const ROUTE_PROGRESS_PERCENT = 100
const RECENT_SPLIT_SECONDS = .85

function isGhostRace(snapshot: RaceSessionSnapshot): boolean {
  const { setup } = snapshot
  return (setup?.mode === 'ghost' || setup?.showBestGhost === true || setup?.weeklyGhost != null) && snapshot.ghostTime !== undefined
}

export function createRaceHudHeader(raceSession: Pick<RaceSessionPort, 'snapshot'>, pauseRace: () => void, edit?: () => void) {
  const { hud, fps, minimap, pause } = createHudChrome(raceSession, pauseRace)
  const initial = raceSession.snapshot()
  const position = createUiSurface('div', 'hud-card race-position', 'live')
  const positionValue = createHudNumber('race-position-value', '1', '/4')
  positionValue.element.dataset.racePosition = ''
  const positionLabel = element('span', 'label', 'POSITION')
  const rank = element('div', 'race-rank')
  rank.append(positionLabel, positionValue.element)
  position.append(edit ? editAction(edit) : rank)

  const timing = createUiSurface('div', 'hud-card race-timing', 'live')
  const lapLabel = element('span', 'label', 'LAP ')
  const lapValue = element('strong', 'race-lap-value', '1/3')
  lapValue.dataset.raceLap = ''
  const lapLine = element('div', 'race-lap-line')
  const meter = element('span', 'race-progress-meter')
  meter.setAttribute('aria-hidden', 'true')
  lapLine.append(lapLabel, lapValue, meter)
  position.append(lapLine)
  const timeValue = createHudNumber('race-clock', '00:00', '.000')
  timeValue.element.dataset.raceTime = ''
  const lapTimes = element('span', 'label')
  lapTimes.dataset.raceLapTimes = ''
  const splitTime = element('span', 'label')
  splitTime.dataset.raceSplit = ''
  const gap = createRaceHudGap()
  rank.append(gap.label)
  timing.append(element('span', 'label', edit ? 'TEST DRIVE' : 'RACE TIME'), timeValue.element, lapTimes, splitTime)
  hud.append(position, timing, pause, minimap.element, fps, gap.cue)
  const renderRacePosition = edit ? () => undefined : createPositionRenderer(positionValue, positionLabel, gap)
  const timingRenderer = createTimingRenderer({ lapLabel, lapValue, meter, timeValue, lapTimes, splitTime })
  if (!initial.setup?.cupTraining) return { element: hud, fps, minimap, renderRacePosition, renderRaceTiming: timingRenderer }
  const panel = createUiSurface('div', 'hud-card race-training', 'live')
  panel.append(element('span', 'label', 'TRAINING'))
  const update = createTrainingStats(panel, initial.telemetry)
  hud.append(panel)
  return { element: hud, fps, minimap, renderRacePosition, renderRaceTiming(snapshot: RaceSessionSnapshot) {
    timingRenderer(snapshot)
    update(snapshot.telemetry)
  } }
}

export function editAction(edit: () => void): HTMLButtonElement {
  // Finish the tap before swapping screens. Pointer-down would deliver the
  // release to Home underneath the new editor.
  const control = button('Edit', 'test-drive-edit', edit, 'icon-button accent test-drive-edit')
  control.setAttribute('aria-label', 'Back to editor')
  control.prepend(editorIcon('draw'))
  return control
}

export function createHudChrome(raceSession: Pick<RaceSessionPort, 'snapshot'>, pauseRace: () => void, minimap = createRaceMinimap()) {
  const hud = element('header', 'race-hud')
  const fps = element('span', 'race-fps', '— FPS')
  fps.setAttribute('aria-label', 'Frames per second')
  fps.hidden = true
  const nearbyRace = raceSession.snapshot().setup?.mode === 'nearby'
  const pause = raceActionButton(nearbyRace ? '☰' : 'Ⅱ', 'pause', pauseRace, 'icon-button race-pause')
  pause.setAttribute('aria-label', nearbyRace ? 'Race menu' : 'Pause race')
  return { hud, fps, minimap, pause }
}

function createPositionRenderer(positionValue: ReturnType<typeof createHudNumber>, positionLabel: HTMLElement, gap: ReturnType<typeof createRaceHudGap>) {
  return (snapshot: RaceSessionSnapshot): void => {
    const { setup, telemetry } = snapshot
    const mode = setup?.mode
    const nearby = mode === 'nearby'
    const ghostRace = isGhostRace(snapshot)
    const timeTrial = mode === 'time-trial'
    const sector = setup?.sectorPractice
    const positionText = sector ? `S${sector.gate}` : nearby && !telemetry.positionKnown ? 'LIVE' : ghostRace
      ? formatRaceTime(snapshot.ghostTime ?? 0)
      : timeTrial ? 'SOLO'
      : `${telemetry.position}/${Math.max(telemetry.position, telemetry.vehicleCount)}`
    const numericRank = positionText.includes('/')
    setAttributeIfChanged(positionValue.element, 'data-style', numericRank ? 'rank' : 'target')
    positionValue.update(positionText, numericRank ? '/' : '.')
    setTextIfChanged(positionLabel, racePositionLabel(snapshot))
    gap.update(snapshot, ghostRace)
  }
}

function createTimingRenderer(view: {
  lapLabel: HTMLElement
  lapValue: HTMLElement
  meter: HTMLElement
  timeValue: ReturnType<typeof createHudNumber>
  lapTimes: HTMLElement
  splitTime: HTMLElement
}) {
  const { lapLabel, lapValue, meter, timeValue, lapTimes, splitTime } = view
  return (snapshot: RaceSessionSnapshot): void => {
    const { telemetry } = snapshot
    const openRoute = telemetry.routeKind === 'point-to-point'
    const ghostRace = isGhostRace(snapshot)
    updateProgress(snapshot, lapLabel, lapValue, meter)
    timeValue.update(formatRaceTime(telemetry.elapsed), '.')
    const bestLap = telemetry.bestLapTime
    setTextIfChanged(lapTimes, openRoute || bestLap == null || ghostRace || snapshot.setup?.cupTraining ? '' : `BEST ${formatRaceTime(bestLap)}`)
    setHiddenIfChanged(lapTimes, !lapTimes.textContent)
    setTextIfChanged(splitTime, latestSplitLabel(snapshot, openRoute))
    setHiddenIfChanged(splitTime, !splitTime.textContent)
    const split = telemetry.latestSplit
    const recent = split && telemetry.phase === 'running' &&
      telemetry.elapsed >= split.time && telemetry.elapsed - split.time < RECENT_SPLIT_SECONDS
    setAttributeIfChanged(splitTime, 'data-split-tone', recent ? ghostGapTone(ghostRace ? telemetry.ghostGap : null, 'recent') : '')
  }
}

/** Keep digit groups mounted while the timer and rank change. */
function createHudNumber(className: string, initial: string, suffix: string) {
  const root = element('strong', className)
  const primary = element('span', 'race-number-main', initial)
  const secondary = element('span', 'race-number-suffix', suffix)
  root.append(primary, secondary)
  return { element: root, update(value: string, separator: string): void {
    const index = value.indexOf(separator)
    setTextIfChanged(primary, index < 0 ? value : value.slice(0, index))
    setTextIfChanged(secondary, index < 0 ? '' : value.slice(index))
  } }
}

function updateProgress({ telemetry, setup }: RaceSessionSnapshot, label: HTMLElement, value: HTMLElement, meter: HTMLElement): void {
  if (setup?.sectorPractice) {
    const gate = setup.sectorPractice.gate
    setTextIfChanged(label, 'TO ')
    setTextIfChanged(value, gate === telemetry.finishGate ? 'FINISH' : `CP ${gate}`)
    setHiddenIfChanged(meter, true)
    return
  }
  if (meter.hidden) setHiddenIfChanged(meter, false)
  updateRaceProgress(telemetry, label, value, meter)
}

function updateRaceProgress(telemetry: RaceSessionSnapshot['telemetry'], label: HTMLElement, value: HTMLElement, meter: HTMLElement): void {
  const byDistance = telemetry.routeKind === 'point-to-point' || telemetry.totalLaps === 1
  const current = Math.min(telemetry.lap + 1, telemetry.totalLaps)
  const fraction = Math.max(0, Math.min(1, telemetry.routeProgress ?? 0))
  const percent = Math.round(fraction * ROUTE_PROGRESS_PERCENT)
  const text = byDistance ? `${percent}%` : `${current}/${telemetry.totalLaps}`
  setTextIfChanged(label, byDistance ? 'PROGRESS ' : 'LAP ')
  if (byDistance) {
    updateDistanceMeter(value, meter, text)
    return
  }
  const fill = `${percent}%`
  if (meter.style.getPropertyValue('--lap-fill') !== fill) meter.style.setProperty('--lap-fill', fill)
  if (value.textContent === text && meter.childElementCount) return
  setTextIfChanged(value, text)
  meter.replaceChildren(...Array.from({ length: telemetry.totalLaps }, (_, index) =>
    element('i', index + 1 === current ? 'current' : index < current ? 'complete' : 'pending')))
}

function updateDistanceMeter(value: HTMLElement, meter: HTMLElement, text: string) {
  if (value.textContent === text && meter.childElementCount) return
  setTextIfChanged(value, text)
  if (meter.childElementCount !== 1) meter.replaceChildren(element('i', 'complete'))
  const fill = meter.firstElementChild
  if (fill instanceof HTMLElement) fill.style.width = text
}

function latestSplitLabel(snapshot: RaceSessionSnapshot, openRoute: boolean): string {
  const { latestSplit: split, finishGate } = snapshot.telemetry
  if (!split) return ''
  const label = split.gate === finishGate
    ? openRoute ? 'FINISH' : `LAP ${split.lap + 1}`
    : `CP ${split.gate}`
  return `${label} ${formatRaceTime(split.time)}`
}

function racePositionLabel(snapshot: RaceSessionSnapshot): string {
  const { setup } = snapshot
  if (!setup) return 'POSITION'
  if (setup.sectorPractice) return 'PRACTICE'
  if (setup.skinTrial || setup.shopTrial) return 'TEST DRIVE'
  if (setup.mode === 'nearby') return 'NEARBY'
  if (isGhostRace(snapshot)) return setup.weeklyGhostName ?? 'GHOST TARGET'
  return setup.mode === 'time-trial' ? 'TIME TRIAL' : 'POSITION'
}
