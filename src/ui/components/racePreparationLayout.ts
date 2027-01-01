import type { CarId } from '@/domain/model'
import type { AppSnapshot } from '@/application/appState'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { createCarPicker, type CarPickerOptions, updateCarPicker } from '@/ui/components/carPicker'
import { button, element } from '@/ui/dom'

interface RacePreparationOptions {
  readonly car: CarId
  readonly selectCar: (car: CarId) => void
  readonly carLocked?: boolean
  readonly appearances?: CarPickerOptions['appearances']
  readonly preview?: HTMLElement | undefined
  readonly metadata: string
  readonly sections: readonly HTMLElement[]
}

/** Shared visual structure only; each race mode owns its controls and policy. */
export function populateRacePreparation(body: HTMLElement, options: RacePreparationOptions) {
  const metadata = element('p', 'modal-subtitle race-preparation-meta', options.metadata)
  const picker = createCarPicker(options.car, options.selectCar, {
    disabled: options.carLocked ?? false,
    appearances: options.appearances,
  })
  mountRacePreparation(body, picker, options.sections, options.preview, metadata)
  return { picker, metadata }
}

/** Mount the same responsive dashboard for race and scoring preparations. */
export function mountRacePreparation(body: HTMLElement, picker: HTMLElement, content: readonly HTMLElement[],
  preview?: HTMLElement, metadata?: HTMLElement): void {
  body.classList.add('race-preparation-body')
  if (preview) body.append(preview)
  if (metadata) body.append(metadata)
  const columns = element('div', 'race-preparation-columns')
  picker.classList.add('race-preparation-picker')
  const sections = element('div', 'race-preparation-sections')
  sections.append(...content)
  columns.append(picker, sections)
  body.append(columns)
}

interface CarAction {
  readonly action: string
  readonly activate: (car: CarId) => void
}

interface PreparationActions {
  readonly discipline: 'race' | 'drift'
  readonly select: (car: CarId) => void
  readonly tune?: CarAction | undefined
  readonly appearance?: CarAction | undefined
}

type Indicators = Pick<CarPickerOptions, 'ghostSetups' | 'masteredCars' | 'masteryLabel'>

/** Race and Arcade use the same allocation. Drift has its own stat order and budget. */
function preparationOptions(state: AppSnapshot, discipline: PreparationActions['discipline'], indicators: Indicators) {
  const tuning = discipline === 'drift'
    ? state.preferences.driftBuilds ?? DEFAULT_DRIFT_BUILDS
    : state.preferences.playerBuilds ?? DEFAULT_PLAYER_BUILDS
  return { ...indicators, showSummary: false, appearances: raceShopAppearances(state), tuning }
}

export function createPreparationCarPicker(initial: CarId, state: AppSnapshot, actions: PreparationActions, badges: Indicators = {}) {
  let car = initial
  const options = preparationOptions(state, actions.discipline, badges)
  let key = JSON.stringify(options)
  const vehicles = createCarPicker(car, actions.select, options)
  vehicles.classList.add('preparation-cars')
  vehicles.setAttribute('aria-label', 'Choose your car')
  const { tune, appearance } = actions
  const group = element('div', 'setup-car-actions')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Selected car actions')
  const tuneButton = tune && button('Tune', tune.action, () => tune.activate(car))
  const appearanceButton = appearance && button('Appearance', appearance.action, () => appearance.activate(car))
  if (tuneButton) group.append(tuneButton)
  if (appearanceButton) group.append(appearanceButton)
  if (group.childElementCount) vehicles.append(group)

  function refreshLabels() {
    tuneButton?.setAttribute('aria-label', `Tune ${vehicleBodyLabel(car)}`)
    appearanceButton?.setAttribute('aria-label', `Appearance for ${vehicleBodyLabel(car)}`)
  }

  function update(value: CarId, snapshot: AppSnapshot, indicators: Indicators = {}) {
    const next = preparationOptions(snapshot, actions.discipline, indicators)
    const nextKey = JSON.stringify(next)
    if (value === car && key === nextKey) return
    car = value
    key = nextKey
    updateCarPicker(vehicles, car, next)
    refreshLabels()
  }

  refreshLabels()
  return { vehicles, update, car: () => car }
}

export function createGarageShortcut(garage: () => void, action = 'setup-garage') {
  return button('Garage', action, garage, 'button garage-setup-link')
}

/** Attach the shared Garage action next to the car picker heading. */
export function addGarageShortcut(body: HTMLElement, garage: (() => void) | undefined, disabled = false, action = 'setup-garage'): void {
  if (!garage) return
  const heading = body.querySelector('.race-preparation-picker > .setup-label')
  if (!heading) return
  const pickerHeader = element('div', 'setup-car-heading')
  const shortcut = createGarageShortcut(garage, action)
  shortcut.disabled = disabled
  heading.replaceWith(pickerHeader)
  pickerHeader.append(heading, shortcut)
}
