import { editorIcon } from '@/ui/editor/editorIcons'
import { CAR_SPECS } from '@/domain/config'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createRaceIcon } from '@/ui/components/raceIcon'
import type { DriftOverlay } from '@/application/appState'
import { CAR_IDS, type CarId } from '@/domain/model'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'
import { driftCourseSettings } from './driftCourseSettings'
import { createModalFrame, setModalTitle } from './modalFrame'
import '@/styles/drift.css'

const panels = new WeakMap<DriftOverlay, HTMLElement>()
const cars = CAR_IDS.map(value => ({ value, label: CAR_SPECS[value].name }))

function summary(result: DriftOverlay['result']): string {
  if (!result) return 'Tap the brake as you turn. Link corners to multiply your points.'
  if (!result.finished) return 'DNF · Finish before time runs out.'
  return `${result.score} pts  ·  Best slide +${result.bestSlide}`
}

function driftPreview(draw: () => void) {
  const map = createUiSurface('div', 'drift-map', 'artwork')
  const canvas = element('canvas')
  canvas.setAttribute('aria-label', 'Drift course. Drag the dots to move turns.')
  const hint = element('span', 'drift-hint', 'Loading the parking lot…')
  const edit = createMenuAction('Edit track', 'drift-edit-track', draw)
  edit.prepend(editorIcon('draw'))
  const layoutActions = element('div', 'drift-layout-actions')
  layoutActions.append(hint, edit)
  map.append(canvas, layoutActions)
  return { map, canvas, hint, edit }
}

export function createDriftModal(overlay: DriftOverlay, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch'>, close: () => void) {
  const previous = panels.get(overlay)
  if (previous) return previous
  const title = overlay.course?.name ?? 'Drift'
  const frame = createModalFrame(title, summary(overlay.result), () => {
    if (frame.overlay.classList.contains('editing-rules') || (frame.overlay.classList.contains('drawing-drift') && draft?.layout().points.length)) showEditor()
    else close()
  }, 'drift-modal')
  const courses = createMenuAction('Courses', 'drift-courses', () => controller.dispatch({ type: 'open-drift-library' }))
  frame.header.append(courses)
  const { map, canvas, hint, edit } = driftPreview(draw)
  let draft: ReturnType<typeof import('@/ui/driftEditor').editor> | undefined
  let car: CarId = overlay.car ?? controller.snapshot().preferences.car
  const route = createMenuChoices('Course', [
    { value: 'sprint', label: 'Point to point' }, { value: 'circuit', label: 'Circuit' },
  ] as const, overlay.layout?.routeKind === 'circuit' ? 'circuit' : 'sprint', value => draft?.select(value))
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
  if (!overlay.course) options.append(route.element)
  options.append(vehicles.element, tune)
  const setup = createMenuAction('Save & rules', 'drift-settings', () => {
    if (!draft) return
    settings.show(draft.layout())
    frame.overlay.classList.add('editing-rules')
    courses.hidden = true
    setModalTitle(frame, 'Course setup')
    subtitle.textContent = 'Apply for this drive or save on this device.'
    frame.body.replaceChildren(settings.form)
    frame.footer.replaceChildren(settings.done, settings.store)
  })
  const subtitle = element('p', 'modal-subtitle', summary(overlay.result))
  frame.header.querySelector('.modal-subtitle')?.replaceWith(subtitle)
  const settings = driftCourseSettings(overlay.course, {
    close: showEditor,
    apply: (seconds, laps) => draft?.setRules(seconds, laps),
    reset: () => { draft?.reset(); showEditor() },
    save: (name, copy) => {
      if (draft) controller.dispatch({ type: 'save-drift-course', layout: draft.layout(), car, name, copy })
    },
  })
  const drive = createMenuAction('Test drive', 'drift-start', () => {
    if (draft) controller.dispatch({ type: 'start-drift', layout: draft.layout(), car })
  }, 'primary')
  function draw() {
    courses.hidden = true
    draft?.draw(frame, showEditor)
  }
  function showEditor() {
    frame.overlay.classList.remove('editing-rules', 'drawing-drift')
    courses.hidden = false
    setModalTitle(frame, title)
    subtitle.textContent = summary(overlay.result)
    frame.body.replaceChildren(map, options)
    frame.footer.replaceChildren(setup, drive)
  }
  route.element.disabled = edit.disabled = setup.disabled = drive.disabled = true
  showEditor()
  panels.set(overlay, frame.overlay)
  void import('@/ui/driftEditor').then(async ({ editor, parking }) => {
    draft = editor(canvas, await parking(), hint, overlay.layout)
    route.element.disabled = edit.disabled = setup.disabled = drive.disabled = false
    if (!draft.layout().points.length) draw()
  }).catch(() => { hint.textContent = 'Could not load Drift. Close and reopen to retry.' })
  return frame.overlay
}
