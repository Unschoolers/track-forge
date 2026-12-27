import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import { element } from '@/ui/dom'
import { setAttributeIfChanged, setHiddenIfChanged, setTextIfChanged } from './raceHudDom'

const MILLISECONDS_PER_SECOND = 1000
const SECOND_DECIMALS = 3
const HOLD_SECONDS = 1
const FADE_SECONDS = 0.2

function roundedGap(delta: number): number {
  return Math.sign(delta) * Math.round(Math.abs(delta) * MILLISECONDS_PER_SECOND)
}

export function ghostGapTone(delta: number | null | undefined, fallback = ''): string {
  if (delta == null || !Number.isFinite(delta) || !roundedGap(delta)) return fallback
  return delta < 0 ? 'ahead' : 'behind'
}

export function formatGap(delta: number): string {
  const ms = roundedGap(delta)
  const sign = ms < 0 ? '−' : ms > 0 ? '+' : ''
  const magnitude = Math.abs(ms)
  return magnitude < MILLISECONDS_PER_SECOND ? `${sign}${magnitude} ms` : `${sign}${(magnitude / MILLISECONDS_PER_SECOND).toFixed(SECOND_DECIMALS)} s`
}

function cueVisible({ state, telemetry }: RaceSessionSnapshot): boolean {
  const split = telemetry.latestSplit
  if (!split || state?.paused || state?.missedCheckpoint || telemetry.phase !== 'running') return false
  return telemetry.elapsed >= split.time && telemetry.elapsed < split.time + HOLD_SECONDS + FADE_SECONDS
}

export function createRaceHudGap() {
  const label = element('span', 'label')
  label.dataset.raceGhostGap = ''
  const cue = element('strong', 'race-gap-cue')
  cue.dataset.raceGapCue = ''
  cue.setAttribute('aria-hidden', 'true')
  cue.style.setProperty('--gap-fade', `${FADE_SECONDS}s`)
  let lastDelta: number | null
  let lastSplit: number | undefined

  function render(delta: number | null, time: number | undefined): void {
    lastSplit = time
    lastDelta = delta
    const text = delta === null ? '' : formatGap(delta)
    setHiddenIfChanged(label, !text)
    setTextIfChanged(label, text ? `GAP ${text}` : '')
    const tone = ghostGapTone(delta)
    setAttributeIfChanged(label, 'data-gap-tone', tone)
    setAttributeIfChanged(cue, 'data-gap-tone', tone)
    if (text) cue.replaceChildren(element('span', undefined, text))
    else cue.replaceChildren()
  }

  function update(snapshot: RaceSessionSnapshot, ghostRace: boolean): void {
    const { ghostGap, latestSplit, elapsed } = snapshot.telemetry
    const delta = ghostRace && ghostGap != null && Number.isFinite(ghostGap) ? ghostGap : null
    const time = delta === null ? undefined : latestSplit?.time
    if (delta !== lastDelta || time !== lastSplit) render(delta, time)
    if (time === undefined || !cueVisible(snapshot)) {
      setHiddenIfChanged(cue, true)
      return
    }
    setAttributeIfChanged(cue, 'data-fading', String(elapsed >= time + HOLD_SECONDS))
    setHiddenIfChanged(cue, false)
  }
  return { label, cue, update }
}
