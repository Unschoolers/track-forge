import { playgroundGates } from '@/application/playground/prepare'
import type { ObjectiveDraft } from '@/application/playground/workshop'
import { PLAYGROUND_SECONDS, totalFuse, type PlaygroundRules, type TimeBombRules } from '@/domain/playground/model'
import { pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { createSectorPicker } from '@/ui/components/sectorMap'
import { attachTrackMapGestures } from '@/ui/components/trackMapGestures'
import { createUiSurface } from '@/ui/dom'
import { secondsControl } from './controls'
import { objectiveMap } from './map'

type ChangeRules = (rules: PlaygroundRules) => void

function sectionTimes(rules: TimeBombRules, count: number) {
  return Array.from({ length: count }, (_, index) => rules.gateSeconds?.[index] ?? rules.bonus)
}

function fuseEditor(draft: ObjectiveDraft, { path, start }: TrackGeometry, gates: readonly number[], change: ChangeRules) {
  const route = { path, reversed: start.reversed, startPathIndex: start.pathIndex, timingGates: gates }
  const sectors = Array.from({ length: gates.length + 1 }, (_, index) => ({
    gate: index + 1, from: index === 0 ? start.pathIndex : pendingTimingGateIndex(route, index),
    to: pendingTimingGateIndex(route, index + 1),
  }))
  let index = 0
  const picker = createSectorPicker(route, sectors, offset => {
    index = (index + offset + sectors.length) % sectors.length
    draw(draft.level.rules)
  })
  const stage = createUiSurface('div', 'play-stage play-section-map', 'artwork')
  picker.map.removeAttribute('aria-hidden')
  picker.map.setAttribute('aria-label', 'Time Bomb sections')
  stage.append(picker.map)
  const camera = attachTrackMapGestures(picker.map, stage)
  const clock = secondsControl(value => {
    const { rules } = draft.level
    if (rules.kind !== 'time-bomb') return
    const gateSeconds = sectionTimes(rules, gates.length)
    if (index > 0) gateSeconds[index - 1] = value
    change({ ...rules, seconds: index === 0 ? value : rules.seconds, gateSeconds })
  })
  function draw(rules: PlaygroundRules) {
    const selected = sectors[index]
    if (!selected || rules.kind !== 'time-bomb') return
    picker.show(selected)
    const grant = rules.gateSeconds?.[index - 1] ?? rules.bonus
    clock.set(index === 0 ? 'Fuse' : 'Add time', index === 0 ? rules.seconds : grant)
    return `${totalFuse(rules, gates.length)} s total`
  }
  return { stage, settings: [picker.controls, clock.row], draw, reset: camera.reset, dispose: camera.destroy }
}

export function objectiveEditor(draft: ObjectiveDraft, compiled: TrackGeometry, change: ChangeRules, refresh: (message?: string) => void) {
  const { track, rules } = draft.level
  if (rules.kind === 'time-bomb') {
    const gates = playgroundGates(track, compiled)
    if (gates.length) return fuseEditor(draft, compiled, gates, change)
  }
  const map = objectiveMap(draft.level, compiled.path, compiled.start.position, (point, radius) => {
    if (rules.kind !== 'time-bomb') refresh(draft.place(point, radius))
  })
  const clock = secondsControl(seconds => change({ ...draft.level.rules, seconds }))
  function draw(current: PlaygroundRules) {
    map.draw(current)
    clock.set('Time limit', current.seconds ?? PLAYGROUND_SECONDS)
    return current.kind === 'coin-rush' ? `${current.coins.length} coins` : 'Objectives'
  }
  return { ...map, settings: rules.kind === 'time-bomb' ? [] : [clock.row], draw }
}
