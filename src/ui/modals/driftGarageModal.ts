import type { AppOverlay } from '@/application/appState'
import { CAR_SPECS } from '@/domain/config'
import type { CarId } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD, DRIFT_ATTRIBUTES, DRIFT_BUDGET, DRIFT_DEFAULT, DRIFT_MAX, DRIFT_MIN,
  type DriftAttribute, type DriftBuild } from '@/domain/race/driftBuild'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createTuningRow, updateTuningPoints } from '@/ui/components/tuningRow'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { DRIFT_LABELS } from '@/ui/components/tuningStatPresentation'
import { createModalFrame } from './modalFrame'

type DriftGarage = Extract<AppOverlay, { type: 'drift-garage' }>
const panels = new WeakMap<DriftGarage, HTMLElement>()
const settings = {
  steering: { label: DRIFT_LABELS.steering, help: 'Raise it to turn tighter at full steering.' },
  rearGrip: { label: DRIFT_LABELS.rearGrip, help: 'Lower it to slide longer. Raise it to straighten sooner.' },
  power: { label: DRIFT_LABELS.power, help: 'Raise it to accelerate harder through a slide.' },
  braking: { label: DRIFT_LABELS.braking, help: 'Lower it to lose less speed when you tap the brake.' },
} satisfies Record<DriftAttribute, { label: string; help: string }>

function carArtwork(car: CarId) {
  const hero = createUiSurface('section', 'garage-rematch-art', 'artwork')
  const slot = element('div', 'garage-art-slot')
  const image = element('img', 'garage-car-art')
  image.src = vehicleBitmapUrl(car)
  image.alt = CAR_SPECS[car].name
  slot.append(image)
  hero.append(slot)
  return hero
}

function createBudget(reset: () => void) {
  const heading = element('div', 'garage-budget')
  const details = element('div', 'garage-budget-details')
  const budget = element('div', 'garage-budget-line')
  budget.setAttribute('aria-live', 'polite')
  const hint = element('span', 'garage-budget-help')
  const button = createMenuAction('Reset', 'drift-tuning-reset', reset)
  details.append(budget, hint)
  heading.append(details, button)
  return { heading, budget, hint, button }
}

function helpPanel() {
  const details = element('details', 'garage-tune-details')
  const summary = element('summary', undefined, 'How each setting works')
  summary.append(createRaceIcon('back', 'garage-numeric-chevron'))
  details.append(summary)
  for (const { label, help } of Object.values(settings)) {
    const line = element('p', 'garage-tune-detail')
    line.append(element('strong', undefined, label), ' · ', help)
    details.append(line)
  }
  return details
}

export function createDriftGarageModal(overlay: DriftGarage, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>,
  close: () => void): HTMLElement {
  const previous = panels.get(overlay)
  if (previous) return previous
  const { car } = overlay
  const saved = controller.snapshot().preferences.driftBuilds?.[car] ?? DEFAULT_DRIFT_BUILD
  let draft: DriftBuild = saved
  const frame = createModalFrame('Drift garage', `${CAR_SPECS[car].name} · Drift only`, close,
    'garage-modal garage-rematch-tune drift-garage', 'screen')
  frame.overlay.style.setProperty('--garage-accent', CAR_SPECS[car].color)
  frame.header.append(carArtwork(car))
  const workspace = createUiSurface('div', 'garage-workspace', 'dense')
  const panel = createUiSurface('section', 'garage-rematch-stats', 'dense')
  panel.setAttribute('aria-label', 'Drift tuning points')
  const budget = createBudget(() => { draft = DEFAULT_DRIFT_BUILD; update() })
  const rows = DRIFT_ATTRIBUTES.map(key => createTuningRow(key, change, {
    label: settings[key].label, min: DRIFT_MIN, max: DRIFT_MAX, slider: true,
  }))
  const save = createMenuAction('Save setup', 'drift-tuning-save', () =>
    controller.dispatch({ type: 'save-drift-build', build: draft }), 'primary')
  panel.append(budget.heading, ...rows.map(({ row }) => row), helpPanel())
  workspace.append(panel)
  frame.body.append(workspace)
  frame.footer.append(save)

  function remaining(): number {
    return DRIFT_BUDGET - DRIFT_ATTRIBUTES.reduce((sum, key) => sum + draft[key], 0)
  }

  function change(key: DriftAttribute, delta: number): void {
    const value = draft[key] + delta
    if (value < DRIFT_MIN || value > DRIFT_MAX || delta > remaining()) return
    draft = { ...draft, [key]: value }
    update()
  }

  function update(): void {
    const free = remaining()
    budget.budget.textContent = `${free} / ${DRIFT_BUDGET} points free`
    budget.hint.textContent = free ? 'Use them now or save for later.' : 'Lower one setting to raise another.'
    budget.button.disabled = DRIFT_ATTRIBUTES.every(key => draft[key] === DRIFT_DEFAULT)
    save.disabled = DRIFT_ATTRIBUTES.every(key => draft[key] === saved[key])
    for (const row of rows) updateTuningPoints(row, draft[row.attribute], saved[row.attribute], DRIFT_DEFAULT, free)
  }
  update()
  panels.set(overlay, frame.overlay)
  return frame.overlay
}
