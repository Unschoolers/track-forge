import type { DriftOverlay } from '@/application/appState'
import { LOT, type Layout } from '@/domain/race/driftLayouts'
import { DEFAULT_DRIFT_ENVIRONMENT } from '@/domain/race/driftAppearance'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import { driftMasteryStars } from '@/domain/progression/driftMastery'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { createDriftMapMastery } from '@/ui/components/masteryStars'
import { getTrackEnvironment } from '@/presentation/environments'
import { createPreparationConditions } from '@/ui/components/preparationConditions'
import { createHomeHeroIcon, createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { button, createUiSurface, element } from '@/ui/dom'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { driftCarPicker } from './driftCarPicker'
import { driftFinish, showDriftTarget } from './driftResult'
import { createModalFrame } from './modalFrame'

type Controller = Pick<UiControllerPort, 'snapshot' | 'dispatch'>

export function presetTitle(layout: Layout) {
  return layout.routeKind === 'circuit' ? 'Parking loop' : 'S-bend'
}

export function describeDrift(layout: Pick<Layout, 'routeKind' | 'seconds' | 'laps'>): string {
  const kind = layout.routeKind === 'circuit' ? `${layout.laps} lap${layout.laps === 1 ? '' : 's'}` : 'Point to point'
  return `${kind} · ${layout.seconds} s`
}

async function drawMap(canvas: HTMLCanvasElement, layout: Layout) {
  const { driftMapSurface, renderDriftLot, context } = await import('@/ui/driftEditor')
  canvas.width = LOT.width
  canvas.height = LOT.height
  renderDriftLot(context(canvas), await driftMapSurface(layout), layout)
}

export function createDriftSolo(overlay: DriftOverlay, layout: Layout, controller: Controller, close: () => void) {
  const car = overlay.car ?? controller.snapshot().preferences.car
  const title = overlay.course?.name ?? presetTitle(layout)
  if (overlay.result) {
    return driftFinish({ title, car, result: overlay.result, best: overlay.bests?.[car] }, {
      close, prepare: () => controller.dispatch({ type: 'prepare-drift' }),
      retry: () => controller.dispatch({ type: 'start-drift', layout, car }),
    })
  }
  const frame = createModalFrame(title, `Drift · ${describeDrift(layout)}`, close,
    'race-setup-modal race-preparation-modal solo-setup drift-solo')
  const lighting = overlay.lighting ?? 'day'
  frame.overlay.style.setProperty('--setup-environment-ground', getTrackEnvironment(layout.environmentId ?? DEFAULT_DRIFT_ENVIRONMENT)[lighting].raceGround)
  const map = createUiSurface('div', 'drift-map', 'artwork')
  const canvas = element('canvas')
  canvas.setAttribute('aria-label', `${title} course map`)
  canvas.setAttribute('aria-busy', 'true')
  map.append(canvas)
  const career = controller.snapshot().career
  if (career) {
    const mastery = career.progress.driftMastery?.[driftMasteryCourse(layout)]
    map.prepend(createDriftMapMastery(driftMasteryStars(mastery), career.readOnly))
  }
  const hint = element('div', 'drift-hint')
  hint.setAttribute('aria-live', 'polite')
  const picker = driftCarPicker(car, controller, selected => showDriftTarget(hint, overlay, selected))
  const conditions = createPreparationConditions(lighting,
    lighting => controller.dispatch({ type: 'set-drift-lighting', lighting, car: picker.car() }), {
      value: overlay.weather ?? DEFAULT_WEATHER,
      select: weather => controller.dispatch({ type: 'set-drift-weather', weather, car: picker.car() }),
    })
  const options = element('div', 'drift-options')
  options.append(picker.vehicles, picker.actions, hint, conditions.lightingSection)
  const edit = button('', 'drift-edit-course', () =>
    controller.dispatch({ type: 'edit-drift-course', car: picker.car() }), 'button tf-menu-icon-action setup-options-link')
  edit.setAttribute('aria-label', 'Edit course')
  edit.append(createHomeNavigationIcon('editor'))
  frame.header.append(edit)
  const drive = button('Start run', 'drift-start', () => controller.dispatch({ type: 'start-drift', layout, car: picker.car() }),
    'button button-primary')
  drive.prepend(createHomeHeroIcon('race'))
  frame.body.append(map, options)
  frame.footer.append(drive)
  drive.disabled = true
  void drawMap(canvas, layout).then(() => {
    canvas.removeAttribute('aria-busy')
    drive.disabled = false
  }).catch(() => {
    map.replaceChildren(element('span', '', 'Could not load Drift. Close and reopen to retry.'))
  })
  return frame.overlay
}
