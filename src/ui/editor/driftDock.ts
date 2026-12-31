import type { AppSnapshot } from '@/application/appState'
import type { DriftDraft } from '@/application/editor/driftDraft'
import type { RouteKind } from '@/domain/model'
import { MIN_DRIFT_SECONDS, MAX_DRIFT_SECONDS } from '@/domain/race/driftLayouts'
import { MAX_RACE_LAPS } from '@/domain/race/raceLaps'
import { element } from '@/ui/dom'
import { secondsControl } from '@/ui/playground/controls'

export function driftDock(route: RouteKind, draft: DriftDraft, update: (seconds: number, laps: number) => void) {
  const dock = element('footer', 'editor-context-dock arcade-dock drift-dock')
  dock.dataset.editorContextDock = ''
  dock.dataset.layout = 'one-row'
  const clock = secondsControl(seconds => update(seconds, draft.laps), { min: MIN_DRIFT_SECONDS, max: MAX_DRIFT_SECONDS })
  clock.set('Time limit', draft.seconds)
  dock.append(clock.row)
  if (route === 'circuit') {
    const label = element('label', 'drift-laps', 'Laps')
    const laps = element('input', 'name-input')
    laps.id = 'drift-laps'
    laps.type = 'number'
    laps.inputMode = 'numeric'
    laps.min = '1'
    laps.max = String(MAX_RACE_LAPS)
    laps.value = String(draft.laps)
    laps.required = true
    laps.onfocus = () => laps.select()
    laps.onchange = () => {
      if (laps.reportValidity()) update(draft.seconds, laps.valueAsNumber)
      else laps.value = String(draft.laps)
    }
    label.append(laps)
    dock.append(label)
  }
  return dock
}

export function driftStatus(state: AppSnapshot, draft: DriftDraft) {
  const hint = state.editor.points.length ? draft.issue ?? 'Ready to play' : 'Draw your course inside the parking lot'
  const pill = element('div', 'status-pill', state.notice ?? hint)
  pill.setAttribute('role', 'status')
  return pill
}
