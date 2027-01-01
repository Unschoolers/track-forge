import type { CarId } from '@/domain/model'
import type { GhostSetup } from '@/application/race/ghostReplay'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { createCarPicker, type CarPickerOptions } from '@/ui/components/carPicker'
import { button, element } from '@/ui/dom'

interface RacePreparationOptions {
  readonly car: CarId
  readonly selectCar: (car: CarId) => void
  readonly carLocked?: boolean
  readonly showCarSummary?: boolean
  readonly tuning?: CarPickerOptions['tuning']
  readonly appearances?: Readonly<Partial<Record<CarId, ShopAppearance>>> | undefined
  readonly ghostSetups?: readonly GhostSetup[] | undefined
  readonly preview?: HTMLElement | undefined
  readonly metadata: string
  readonly sections: readonly HTMLElement[]
}

/** Shared visual structure only; each race mode owns its controls and policy. */
export function populateRacePreparation(body: HTMLElement, options: RacePreparationOptions) {
  const metadata = element('p', 'modal-subtitle race-preparation-meta', options.metadata)
  const picker = createCarPicker(options.car, options.selectCar, {
    disabled: options.carLocked ?? false,
    ghostSetups: options.ghostSetups,
    appearances: options.appearances,
    showSummary: options.showCarSummary ?? true,
    tuning: options.tuning,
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
  readonly activate: () => void
}

export function createPreparationCarActions(tune?: CarAction, appearance?: CarAction) {
  const group = element('div', 'setup-car-actions')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Selected car actions')
  const tuneButton = tune && button('Tune', tune.action, tune.activate)
  const appearanceButton = appearance && button('Appearance', appearance.action, appearance.activate)
  if (tuneButton) group.append(tuneButton)
  if (appearanceButton) group.append(appearanceButton)
  return { group, tuneButton, appearanceButton }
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
