import type { CarId } from '@/domain/model'
import type { AppSnapshot } from '@/application/appState'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { DEFAULT_DRIFT_BUILDS } from '@/domain/race/driftBuild'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { createCarPicker, type CarPickerOptions, updateCarPicker } from '@/ui/components/carPicker'
import { button, element, labelGroup } from '@/ui/dom'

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

interface PickerActions {
  readonly discipline: 'race' | 'drift' | 'stock'
  readonly select: (car: CarId) => void
  readonly carLocked?: boolean
  readonly garage: {
    readonly tune: CarAction
    readonly appearance: CarAction
    readonly disabled?: boolean
  } | undefined
}

export type PreparationCars = Pick<AppSnapshot, 'raceShopAppearances' | 'quests'> & {
  readonly preferences: Pick<AppSnapshot['preferences'], 'playerBuilds' | 'driftBuilds'>
}

type Indicators = Pick<CarPickerOptions, 'ghostSetups' | 'masteredCars' | 'masteryLabel'>

/** Race and Arcade use the same allocation. Drift has its own stat order and budget. */
function preparationOptions(state: PreparationCars, { discipline, carLocked }: PickerActions, indicators: Indicators) {
  const tuning = discipline === 'drift'
    ? state.preferences.driftBuilds ?? DEFAULT_DRIFT_BUILDS
    : discipline === 'stock' ? DEFAULT_PLAYER_BUILDS : state.preferences.playerBuilds ?? DEFAULT_PLAYER_BUILDS
  return { ...indicators, disabled: carLocked ?? false, showSummary: false, appearances: raceShopAppearances(state), tuning }
}

export function createPreparationCarPicker(initial: CarId, state: PreparationCars, actions: PickerActions, badges: Indicators = {}) {
  let car = initial
  const options = preparationOptions(state, actions, badges)
  let key = JSON.stringify(options)
  const vehicles = createCarPicker(car, actions.select, options)
  vehicles.classList.add('preparation-cars')
  vehicles.setAttribute('aria-label', 'Choose your car')
  const refreshLabels = mountGarageActions(vehicles, actions, () => car)

  function update(value: CarId, snapshot: PreparationCars, indicators: Indicators = {}) {
    const next = preparationOptions(snapshot, actions, indicators)
    const nextKey = JSON.stringify(next)
    if (value === car && key === nextKey) return
    car = value
    key = nextKey
    updateCarPicker(vehicles, car, next)
    refreshLabels?.()
  }

  refreshLabels?.()
  return { vehicles, update, car: () => car }
}

function mountGarageActions(vehicles: HTMLElement, { garage, discipline }: PickerActions, selected: () => CarId) {
  if (!garage) return
  const { tune, appearance } = garage
  const group = labelGroup(element('div', 'setup-car-actions'), 'Selected car actions')
  const tuneButton = discipline === 'stock' ? undefined : button('Tune', tune.action, () => tune.activate(selected()))
  const appearanceButton = button('Appearance', appearance.action, () => appearance.activate(selected()))
  appearanceButton.disabled = garage.disabled ?? false
  if (tuneButton) {
    tuneButton.disabled = appearanceButton.disabled
    group.append(tuneButton)
  }
  group.append(appearanceButton)
  vehicles.append(group)
  return () => {
    const label = vehicleBodyLabel(selected())
    tuneButton?.setAttribute('aria-label', `Tune ${label}`)
    appearanceButton.setAttribute('aria-label', `Appearance for ${label}`)
  }
}

export function createGarageShortcut(garage: () => void) {
  return button('Garage', 'setup-garage', garage, 'button garage-setup-link')
}
