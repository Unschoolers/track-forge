import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createRaceMinimap } from '@/ui/components/raceMinimap'
import { setTextIfChanged, setHiddenIfChanged } from './raceHudDom'

const ROUTE_PROGRESS_PERCENT = 100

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
  const positionValue = element('strong', 'hud-value', '1/4')
  positionValue.dataset.racePosition = ''
  const positionLabel = element('span', 'label', 'POSITION')
  position.append(positionValue, positionLabel)
  if (raceSession.snapshot().setup?.previewSkin) position.append(element('span', 'label', 'ADMIN PREVIEW'))
  const minimap = createRaceMinimap()
  const leftHud = element('div', 'race-hud-left')
  leftHud.append(position, minimap.element)

  const lap = createUiSurface('div', 'hud-card race-timing align-right', 'live')
  const lapValue = element('strong', 'hud-value', '1/3')
  lapValue.dataset.raceLap = ''
  const timeValue = element('span', 'label', '00:00.000')
  timeValue.dataset.raceTime = ''
  const lapTimes = element('span', 'label')
  lapTimes.dataset.raceLapTimes = ''
  const splitTime = element('span', 'label')
  splitTime.dataset.raceSplit = ''
  const gap = element('span', 'label')
  gap.dataset.raceGhostGap = ''
  const pause = button('☰', 'pause', pauseRace, 'icon-button')
  pause.setAttribute('aria-label', raceSession.snapshot().setup?.mode === 'nearby' ? 'Race menu' : 'Pause race')
  position.append(gap)
  lap.append(lapValue, timeValue, lapTimes, splitTime)
  lap.append(fps)
  hud.append(leftHud, pause, lap)
  const renderRacePosition = (snapshot: RaceSessionSnapshot): void => {
    const { setup, telemetry } = snapshot
    const mode = setup?.mode
    const nearby = mode === 'nearby'
    const ghostRace = isGhostRace(snapshot)
    const timeTrial = mode === 'time-trial'
    setTextIfChanged(positionValue, nearby && !telemetry.positionKnown ? 'LIVE' : ghostRace
      ? formatRaceTime(snapshot.ghostTime ?? 0)
      : timeTrial ? 'SOLO'
      : `${telemetry.position}/${Math.max(telemetry.position, telemetry.vehicleCount)}`)
    setTextIfChanged(positionLabel, racePositionLabel(snapshot))
    const delta = telemetry.ghostGap
    setTextIfChanged(gap, ghostRace && delta != null
      ? `GAP ${delta >= 0 ? '+' : '−'}${formatRaceTime(Math.abs(delta))}` : '')
    setHiddenIfChanged(gap, !gap.textContent)
  }
  const renderRaceTiming = (snapshot: RaceSessionSnapshot): void => {
    const { telemetry } = snapshot
    const openRoute = telemetry.routeKind === 'point-to-point'
    const ghostRace = isGhostRace(snapshot)
    setTextIfChanged(lapValue, raceProgressLabel(snapshot))
    setTextIfChanged(timeValue, formatRaceTime(telemetry.elapsed))
    const bestLap = telemetry.bestLapTime
    setTextIfChanged(lapTimes, openRoute || bestLap == null || ghostRace ? '' : `BEST ${formatRaceTime(bestLap)}`)
    setHiddenIfChanged(lapTimes, !lapTimes.textContent)
    setTextIfChanged(splitTime, latestSplitLabel(snapshot, openRoute))
    setHiddenIfChanged(splitTime, !splitTime.textContent)
  }
  return { element: hud, fps, minimap, renderRacePosition, renderRaceTiming }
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
