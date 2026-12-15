import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createRaceMinimap } from '@/ui/components/raceMinimap'
import { setTextIfChanged, setHiddenIfChanged, setAttributeIfChanged } from './raceHudDom'

const ROUTE_PROGRESS_PERCENT = 100
const RECENT_SPLIT_SECONDS = .85

function isGhostRace(snapshot: RaceSessionSnapshot): boolean {
  const { setup } = snapshot
  return (setup?.mode === 'ghost' || setup?.showBestGhost === true || setup?.weeklyGhost != null) && snapshot.ghostTime !== undefined
}

export function createRaceHudHeader(raceSession: RaceSessionPort, pauseRace: () => void) {
  const hud = element('header', 'race-hud')
  const fps = element('span', 'race-fps', '— FPS')
  fps.setAttribute('aria-label', 'Frames per second')
  fps.hidden = true
  const position = createUiSurface('div', 'hud-card race-position', 'live')
  const positionValue = createHudNumber('race-position-value', '1', '/4')
  positionValue.element.dataset.racePosition = ''
  const positionLabel = element('span', 'label', 'POSITION')
  position.append(positionValue.element, positionLabel)
  if (raceSession.snapshot().setup?.previewSkin) position.append(element('span', 'label', 'ADMIN PREVIEW'))
  const minimap = createRaceMinimap()
  const leftHud = element('div', 'race-hud-left')
  leftHud.append(position, minimap.element)

  const lap = createUiSurface('div', 'hud-card race-timing align-right', 'live')
  const lapLabel = element('span', 'label', 'LAP ')
  const lapValue = element('strong', 'race-lap-value', '1/3')
  lapValue.dataset.raceLap = ''
  const lapLine = element('div', 'race-lap-line')
  lapLine.append(lapLabel, lapValue)
  const timeValue = createHudNumber('race-clock', '00:00', '.000')
  timeValue.element.dataset.raceTime = ''
  const lapTimes = element('span', 'label')
  lapTimes.dataset.raceLapTimes = ''
  const splitTime = element('span', 'label')
  splitTime.dataset.raceSplit = ''
  const gap = element('span', 'label')
  gap.dataset.raceGhostGap = ''
  const nearbyRace = raceSession.snapshot().setup?.mode === 'nearby'
  const pause = button(nearbyRace ? '☰' : 'Ⅱ', 'pause', pauseRace, 'icon-button race-pause')
  pause.setAttribute('aria-label', nearbyRace ? 'Race menu' : 'Pause race')
  position.append(gap)
  lap.append(lapLine, timeValue.element, lapTimes, splitTime)
  lap.append(fps)
  hud.append(leftHud, pause, lap)
  const renderRacePosition = (snapshot: RaceSessionSnapshot): void => {
    const { setup, telemetry } = snapshot
    const mode = setup?.mode
    const nearby = mode === 'nearby'
    const ghostRace = isGhostRace(snapshot)
    const timeTrial = mode === 'time-trial'
    const positionText = nearby && !telemetry.positionKnown ? 'LIVE' : ghostRace
      ? formatRaceTime(snapshot.ghostTime ?? 0)
      : timeTrial ? 'SOLO'
      : `${telemetry.position}/${Math.max(telemetry.position, telemetry.vehicleCount)}`
    const numericRank = positionText.includes('/')
    setAttributeIfChanged(positionValue.element, 'data-style', numericRank ? 'rank' : 'target')
    positionValue.update(positionText, numericRank ? '/' : '.')
    setTextIfChanged(positionLabel, racePositionLabel(snapshot))
    const delta = telemetry.ghostGap
    setTextIfChanged(gap, ghostRace && delta != null
      ? `GAP ${delta >= 0 ? '+' : '−'}${formatRaceTime(Math.abs(delta))}` : '')
    setHiddenIfChanged(gap, !gap.textContent)
    setAttributeIfChanged(gap, 'data-gap-tone', ghostGapTone(ghostRace ? delta : null))
  }
  const renderRaceTiming = (snapshot: RaceSessionSnapshot): void => {
    const { telemetry } = snapshot
    const openRoute = telemetry.routeKind === 'point-to-point'
    const ghostRace = isGhostRace(snapshot)
    setTextIfChanged(lapLabel, openRoute ? 'PROGRESS ' : 'LAP ')
    setTextIfChanged(lapValue, raceProgressLabel(snapshot))
    timeValue.update(formatRaceTime(telemetry.elapsed), '.')
    const bestLap = telemetry.bestLapTime
    setTextIfChanged(lapTimes, openRoute || bestLap == null || ghostRace ? '' : `BEST ${formatRaceTime(bestLap)}`)
    setHiddenIfChanged(lapTimes, !lapTimes.textContent)
    setTextIfChanged(splitTime, latestSplitLabel(snapshot, openRoute))
    setHiddenIfChanged(splitTime, !splitTime.textContent)
    const split = telemetry.latestSplit
    const recent = split && telemetry.phase === 'running' &&
      telemetry.elapsed >= split.time && telemetry.elapsed - split.time < RECENT_SPLIT_SECONDS
    setAttributeIfChanged(splitTime, 'data-split-tone', recent ? ghostGapTone(ghostRace ? telemetry.ghostGap : null, 'recent') : '')
  }
  return { element: hud, fps, minimap, renderRacePosition, renderRaceTiming }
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

function ghostGapTone(delta: number | null | undefined, fallback = ''): string {
  if (delta == null || !Number.isFinite(delta) || delta === 0) return fallback
  return delta < 0 ? 'ahead' : 'behind'
}

function raceProgressLabel(snapshot: RaceSessionSnapshot): string {
  const { telemetry } = snapshot
  if (telemetry.routeKind === 'point-to-point') {
    return `${Math.round(Math.max(0, Math.min(1, telemetry.routeProgress ?? 0)) * ROUTE_PROGRESS_PERCENT)}%`
  }
  return `${Math.min(telemetry.lap + 1, telemetry.totalLaps)}/${telemetry.totalLaps}`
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
  if (snapshot.setup?.mode === 'nearby') return 'NEARBY'
  if (isGhostRace(snapshot)) return snapshot.setup?.weeklyGhostName ?? 'GHOST TARGET'
  return snapshot.setup?.mode === 'time-trial' ? 'TIME TRIAL' : 'POSITION'
}
