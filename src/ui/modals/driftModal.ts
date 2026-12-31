import { CAR_SPECS } from '@/domain/config'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createRaceIcon } from '@/ui/components/raceIcon'
import type { DriftOverlay } from '@/application/appState'
import { CAR_IDS, type CarId } from '@/domain/model'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'
import { createModalFrame } from './modalFrame'
import '@/styles/drift.css'

const panels = new WeakMap<DriftOverlay, HTMLElement>()
const cars = CAR_IDS.map(value => ({ value, label: CAR_SPECS[value].name }))

function summary(result: DriftOverlay['result']): string {
  if (!result) return 'Tap the brake as you turn. Link corners to multiply your points.'
  if (!result.finished) return 'DNF · Finish before time runs out.'
  return `${result.score} pts  ·  Best slide +${result.bestSlide}`
}

export function createDriftModal(overlay: DriftOverlay, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>, close: () => void) {
  const previous = panels.get(overlay)
  if (previous) return previous
  const frame = createModalFrame('Drift', summary(overlay.result), close, 'drift-modal')
  const map = createUiSurface('div', 'drift-map', 'artwork')
  const canvas = element('canvas')
  canvas.setAttribute('aria-label', 'Drift course. Drag the dots to move turns.')
  const hint = element('span', 'drift-hint', 'Loading the parking lot…')
  map.append(canvas, hint)
  let draft: ReturnType<typeof import('@/ui/driftEditor').editor> | undefined
  let car: CarId = overlay.car ?? controller.snapshot().preferences.car
  const route = createMenuChoices('Course', [
    { value: 'sprint', label: 'Point to point' }, { value: 'circuit', label: 'Circuit · 2 laps' },
  ] as const, (overlay.layout?.laps ?? 1) > 1 ? 'circuit' : 'sprint', value => draft?.select(value))
  const tune = createMenuAction('', 'drift-tune', () => controller.dispatch({ type: 'tune-drift', car }))
  const image = element('img')
  image.alt = ''
  const caption = element('span')
  tune.append(image, caption, createRaceIcon('back', 'drift-tune-chevron'))
  function selectCar(value: CarId) {
    car = value
    image.src = vehicleBitmapUrl(car)
    caption.textContent = `Tune ${CAR_SPECS[car].name}`
  }
  selectCar(car)
  const vehicles = createMenuChoices('Car', cars, car, selectCar)
  const options = element('div', 'drift-options')
  options.append(route.element, vehicles.element, tune)
  const reset = createMenuAction('Reset course', 'drift-reset', () => draft?.reset())
  const drive = createMenuAction('Test drive', 'drift-start', () => {
    if (draft) controller.dispatch({ type: 'start-drift', layout: draft.layout(), car })
  }, 'primary')
  route.element.disabled = reset.disabled = drive.disabled = true
  frame.body.append(map, options)
  frame.footer.append(reset, drive)
  panels.set(overlay, frame.overlay)
  void import('@/ui/driftEditor').then(async ({ editor, parking }) => {
    draft = editor(canvas, await parking(), hint, overlay.layout)
    route.element.disabled = reset.disabled = drive.disabled = false
  }).catch(() => { hint.textContent = 'Could not load Drift. Close and reopen to retry.' })
  return frame.overlay
}
