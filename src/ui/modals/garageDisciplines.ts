import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { CarId } from '@/domain/model'
import { DRIFT_ATTRIBUTES, DRIFT_BUDGET, DRIFT_DEFAULT, DRIFT_MAX, DRIFT_MIN, type DriftAttribute } from '@/domain/race/driftBuild'
import { DRIFT_LABELS } from '@/ui/components/tuningStatPresentation'
import { createTuningRow, updateTuningPoints } from '@/ui/components/tuningRow'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { GarageTuningDraft } from './garageTuningDraft'
import { createGarageTuningPanel } from './garageTuningPanel'

const advice: Record<DriftAttribute, string> = {
  steering: 'Raise it to turn tighter at full steering.',
  rearGrip: 'Lower it to slide longer. Raise it to straighten sooner.',
  power: 'Raise it to accelerate harder through a slide.',
  braking: 'Lower it to lose less speed when you tap the brake.',
}

function driftRows(change: (key: DriftAttribute, delta: number) => void) {
  const heading = element('div', 'garage-budget')
  const details = element('div', 'garage-budget-details')
  const context = element('span', 'garage-tune-context')
  const hint = element('span', 'garage-budget-help')
  const count = element('strong', 'garage-budget-count')
  count.setAttribute('aria-live', 'polite')
  details.append(context, element('span', 'garage-budget-label', 'Points available'), hint)
  heading.append(details, count)
  const help = element('details', 'garage-tune-details')
  help.append(element('summary', undefined, 'How each setting works'))
  const rows = DRIFT_ATTRIBUTES.map(key => {
    const tip = element('p', 'garage-tune-detail')
    tip.append(element('strong', undefined, DRIFT_LABELS[key]), ' · ', advice[key])
    help.append(tip)
    return createTuningRow(key, change, { label: DRIFT_LABELS[key], min: DRIFT_MIN, max: DRIFT_MAX, slider: true })
  })
  return {
    nodes: [heading, ...rows.map(row => row.row), help],
    update({ car, draft, saved, available }: ReturnType<GarageTuningDraft['driftPreview']>) {
      count.textContent = String(available)
      count.dataset.available = String(available > 0)
      count.setAttribute('aria-label', `${available} of ${DRIFT_BUDGET} points available`)
      context.textContent = `${vehicleBodyLabel(car)} · Drift`
      hint.textContent = available ? 'Spend or keep your remaining points.' : 'Remove a point to redistribute it.'
      for (const row of rows) updateTuningPoints(row, draft[row.attribute], saved[row.attribute], DRIFT_DEFAULT, available)
    },
  }
}

export function createGarageDisciplines(draft: GarageTuningDraft, current: () => CarId, refresh: () => void, rematch: boolean) {
  const race = createGarageTuningPanel((key, delta) => { draft.changeRace(current(), key, delta); refresh() }, rematch, draft.dual)
  const { element: panel, heading } = race
  const updateRace = () => race.update(draft.racePreview(current()))
  if (!draft.dual) return { element: panel, heading, update: updateRace }

  const raceNodes = [...panel.children]
  const drift = driftRows((key, delta) => { draft.changeDrift(current(), key, delta); refresh() })
  const control = element('div', 'garage-discipline')
  control.setAttribute('role', 'group')
  control.setAttribute('aria-label', 'Tuning setup')
  const raceTab = createMenuAction('Race', 'garage-tune-race', () => { draft.tab = 'race'; refresh() })
  const driftTab = createMenuAction('Drift', 'garage-tune-drift', () => { draft.tab = 'drift'; refresh() })
  control.append(raceTab, driftTab)
  panel.prepend(control)

  function update() {
    const drifting = draft.tab === 'drift'
    if (panel.dataset.discipline !== draft.tab) {
      panel.dataset.discipline = draft.tab
      panel.setAttribute('aria-label', drifting ? 'Drift tuning points' : 'Race tuning points')
      // Only mount the active rows. Both disciplines have an independent Braking control.
      raceTab.setAttribute('aria-pressed', String(!drifting))
      driftTab.setAttribute('aria-pressed', String(drifting))
      for (const node of drifting ? raceNodes : drift.nodes) node.remove()
      panel.append(...(drifting ? drift.nodes : raceNodes))
    }
    if (drifting) drift.update(draft.driftPreview(current()))
    else updateRace()
  }

  return { element: panel, heading, update }
}
