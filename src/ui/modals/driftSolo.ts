import type { AppSnapshot, DriftOverlay } from '@/application/appState'
import type { DriftSkillGoal } from '@/domain/race/driftSkillGoal'
import { createDriftOverview } from '@/ui/components/driftOverview'
import type { Layout } from '@/domain/race/driftLayouts'
import { DEFAULT_DRIFT_ENVIRONMENT } from '@/domain/race/driftAppearance'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import type { CarId } from '@/domain/model'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { createDriftMapMastery } from '@/ui/components/masteryStars'
import { getTrackEnvironment } from '@/presentation/environments'
import { createPreparationConditions } from '@/ui/components/preparationConditions'
import { mountRacePreparation } from '@/ui/components/racePreparationLayout'
import { createHomeHeroIcon, createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { button, createUiSurface, element } from '@/ui/dom'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { driftCarPicker } from './driftCarPicker'
import { driftFinish, showDriftTarget } from './driftResult'
import { createModalFrame } from './modalFrame'

type Controller = Pick<UiControllerPort, 'snapshot' | 'dispatch'>
type Update = (overlay: DriftOverlay, layout: Layout) => boolean
const updates = new WeakMap<HTMLElement, Update>()

export function presetTitle(layout: Layout) {
  return layout.routeKind === 'circuit' ? 'Parking loop' : 'S-bend'
}

export function describeDrift(layout: Pick<Layout, 'routeKind' | 'seconds' | 'laps'>): string {
  const kind = layout.routeKind === 'circuit' ? `${layout.laps} lap${layout.laps === 1 ? '' : 's'}` : 'Point to point'
  return `${kind} · ${layout.seconds} s`
}

export function createDriftSolo(overlay: DriftOverlay, layout: Layout, controller: Controller, close: () => void, existing?: HTMLElement) {
  const update = existing && updates.get(existing)
  if (existing && update?.(overlay, layout)) return existing
  const car = overlay.car ?? controller.snapshot().preferences.car
  const title = overlay.course?.name ?? presetTitle(layout)
  if (overlay.result) {
    return driftFinish({ title, car, result: overlay.result, best: overlay.bests?.[car] }, {
      close, prepare: () => controller.dispatch({ type: 'prepare-drift' }),
      retry: () => controller.dispatch({ type: 'start-drift', layout, car }),
    })
  }
  return createDriftPreparation(overlay, layout, controller, close, title)
}

/** Retain the dashboard and its artwork while condition and selection state changes. */
function createDriftPreparation(initial: DriftOverlay, layout: Layout, controller: Controller, close: () => void, title: string) {
  let overlay = initial
  const state = controller.snapshot()
  const frame = createModalFrame(title, `Drift · ${describeDrift(layout)}`, close,
    'race-setup-modal race-preparation-modal solo-setup drift-solo')
  const map = createDriftMap(title, layout)
  const target = createUiSurface('section', 'setup-settings-group', 'dense')
  const hint = element('div', 'drift-hint')
  hint.setAttribute('aria-live', 'polite')
  target.append(hint)
  const picker = driftCarPicker(initial.car ?? state.preferences.car, map.courseKey, controller, selected => {
    showDriftTarget(hint, overlay, selected)
    map.updateMastery(controller.snapshot().career, selected)
  })
  const conditions = createPreparationConditions(initial.lighting ?? 'day',
    lighting => controller.dispatch({ type: 'set-drift-lighting', lighting, car: picker.car() }), {
      value: initial.weather ?? DEFAULT_WEATHER,
      select: weather => controller.dispatch({ type: 'set-drift-weather', weather, car: picker.car() }),
    })
  const edit = button('', 'drift-edit-course', () =>
    controller.dispatch({ type: 'edit-drift-course', car: picker.car() }), 'button tf-menu-icon-action setup-options-link')
  edit.setAttribute('aria-label', 'Edit course')
  edit.append(createHomeNavigationIcon('editor'))
  frame.header.append(edit)
  const drive = button('Start run', 'drift-start', () => controller.dispatch({ type: 'start-drift', layout, car: picker.car() }),
    'button button-primary')
  drive.prepend(createHomeHeroIcon('race'))
  mountRacePreparation(frame.body, picker.vehicles, [target, conditions.lightingSection], map.panel)
  frame.footer.append(drive)
  showDriftTarget(hint, initial, picker.car())
  drive.disabled = true
  void map.ready.then(goal => {
    if (!goal) return
    map.updateMastery(controller.snapshot().career, picker.car(), goal)
    drive.disabled = false
  })

  function syncPresentation(next: DriftOverlay, nextLayout: Layout): boolean {
    if (!sameDriftCourse(initial, next) || nextLayout !== layout) return false
    const current = controller.snapshot()
    const car = next.car !== overlay.car ? next.car ?? current.preferences.car : picker.car()
    if (car !== picker.car() || next.bests !== overlay.bests) showDriftTarget(hint, next, car)
    picker.update(car, current)
    overlay = next
    const lighting = overlay.lighting ?? 'day'
    conditions.update(lighting, overlay.weather ?? DEFAULT_WEATHER)
    const ground = getTrackEnvironment(layout.environmentId ?? DEFAULT_DRIFT_ENVIRONMENT)[lighting].raceGround
    if (frame.overlay.style.getPropertyValue('--setup-environment-ground') !== ground) frame.overlay.style.setProperty('--setup-environment-ground', ground)
    map.updateMastery(current.career, car)
    return true
  }

  updates.set(frame.overlay, syncPresentation)
  syncPresentation(initial, layout)
  return frame.overlay
}

function sameDriftCourse(initial: DriftOverlay, next: DriftOverlay): boolean {
  return !next.result && next.course === initial.course && next.solo === initial.solo && next.source === initial.source
}

function createDriftMap(title: string, layout: Layout) {
  const { panel, ready } = createDriftOverview(title, layout)
  const courseKey = driftMasteryCourse(layout)
  let previousMasteryKey: string | undefined

  let skill: DriftSkillGoal | undefined

  function updateMastery(career: AppSnapshot['career'], car: CarId, goal = skill): void {
    skill = goal
    const mastery = career?.progress.driftMastery?.[courseKey]
    const key = JSON.stringify([mastery, career?.readOnly, car, goal])
    if (key === previousMasteryKey) return
    previousMasteryKey = key
    panel.querySelector('.map-mastery')?.remove()
    panel.prepend(createDriftMapMastery(mastery, career?.readOnly ?? true, car, goal))
  }

  return { panel, ready, courseKey, updateMastery }
}
