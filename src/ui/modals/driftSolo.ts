import type { DriftOverlay } from '@/application/appState'
import { CAR_SPECS } from '@/domain/config'
import type { CarId } from '@/domain/model'
import { LOT, type Layout } from '@/domain/race/driftLayouts'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { driftCarPicker } from './driftCarPicker'
import { createModalFrame, type ModalFrame } from './modalFrame'

const PRECISION = 2
type Controller = Pick<UiControllerPort, 'snapshot' | 'dispatch'>
type Result = NonNullable<DriftOverlay['result']>

export function presetTitle(layout: Layout) {
  return layout.routeKind === 'circuit' ? 'Parking loop' : 'S-bend'
}

export function describeDrift(layout: Layout): string {
  const kind = layout.routeKind === 'circuit' ? `${layout.laps} lap${layout.laps === 1 ? '' : 's'}` : 'Point to point'
  return `${kind} · ${layout.seconds} s`
}

function statistic(name: string, value: string) {
  const row = element('div', 'drift-stat')
  row.append(element('dt', '', name), element('dd', '', value))
  return row
}

function showResult(frame: ModalFrame, result: Result, car: CarId, controller: Controller, start: (car: CarId) => void) {
  frame.overlay.classList.add('drift-result')
  const hero = createUiSurface('div', 'drift-total', 'artwork')
  const image = element('img')
  image.src = vehicleBitmapUrl(car)
  image.alt = CAR_SPECS[car].name
  const title = element('strong', 'drift-points', result.finished ? `${result.score.toLocaleString('en-US')} pts` : 'DNF')
  const status = result.finished ? 'Finished' : `Time ran out · ${result.score} pts banked`
  hero.append(image, title, element('span', 'drift-outcome', status))
  const stats = element('dl', 'drift-stats')
  stats.append(
    statistic(result.finished ? 'Finish time' : 'Time limit', formatRaceTime(result.elapsed)),
    statistic('Scoring time', `${result.scoringSeconds.toFixed(PRECISION)} s`),
    statistic('Best slide', `${result.bestSlide} pts`),
  )
  frame.body.append(hero, stats)
  frame.footer.append(
    createMenuAction('Setup', 'drift-prepare', () => controller.dispatch({ type: 'prepare-drift' })),
    createMenuAction('Retry', 'drift-retry', () => start(car), 'primary'),
  )
}

async function drawMap(canvas: HTMLCanvasElement, layout: Layout) {
  const { parking, renderDriftLot, context } = await import('@/ui/driftEditor')
  canvas.width = LOT.width
  canvas.height = LOT.height
  renderDriftLot(context(canvas), await parking(), layout)
}

export function createDriftSolo(overlay: DriftOverlay, layout: Layout, controller: Controller, close: () => void) {
  const car = overlay.car ?? controller.snapshot().preferences.car
  const title = overlay.course?.name ?? presetTitle(layout)
  const frame = createModalFrame(title, describeDrift(layout), close, 'drift-modal drift-solo')
  const start = (selected: CarId) => controller.dispatch({ type: 'start-drift', layout, car: selected })
  if (overlay.result) {
    showResult(frame, overlay.result, car, controller, start)
    return frame.overlay
  }
  const map = createUiSurface('div', 'drift-map', 'artwork')
  const canvas = element('canvas')
  canvas.setAttribute('aria-label', `${title} course map`)
  const hint = element('span', 'drift-hint', 'Loading the parking lot…')
  map.append(canvas, hint)
  const picker = driftCarPicker(car, controller)
  const options = element('div', 'drift-options')
  options.append(picker.vehicles, picker.tune)
  const edit = createMenuAction('Edit course', 'drift-edit-course', () =>
    controller.dispatch({ type: 'edit-drift-course', car: picker.car() }))
  const drive = createMenuAction('Start run', 'drift-start', () => start(picker.car()), 'primary')
  frame.body.append(map, options)
  frame.footer.append(edit, drive)
  drive.disabled = true
  void drawMap(canvas, layout).then(() => {
    hint.textContent = 'Link drifts and finish before time runs out.'
    drive.disabled = false
  }).catch(() => { hint.textContent = 'Could not load Drift. Close and reopen to retry.' })
  return frame.overlay
}
