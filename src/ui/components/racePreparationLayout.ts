import type { CarId } from '@/domain/model'
import type { GhostSetup } from '@/application/race/ghostReplay'
import type { PlayerBuilds } from '@/domain/race/playerStatAllocation'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { createCarPicker } from '@/ui/components/carPicker'
import { button, element } from '@/ui/dom'

interface RacePreparationOptions {
  readonly car: CarId
  readonly selectCar: (car: CarId) => void
  readonly carLocked?: boolean
  readonly showCarSummary?: boolean
  readonly tuning?: PlayerBuilds | undefined
  readonly appearances?: Readonly<Partial<Record<CarId, ShopAppearance>>> | undefined
  readonly ghostSetups?: readonly GhostSetup[] | undefined
  readonly preview?: HTMLElement | undefined
  readonly metadata: string
  readonly sections: readonly HTMLElement[]
}

/** Shared visual structure only; each race mode owns its controls and policy. */
export function populateRacePreparation(body: HTMLElement, options: RacePreparationOptions) {
  body.classList.add('race-preparation-body')
  if (options.preview) body.append(options.preview)
  const metadata = element('p', 'modal-subtitle race-preparation-meta', options.metadata)
  body.append(metadata)
  const columns = element('div', 'race-preparation-columns')
  const picker = createCarPicker(options.car, options.selectCar, {
    disabled: options.carLocked ?? false,
    ghostSetups: options.ghostSetups,
    appearances: options.appearances,
    showSummary: options.showCarSummary ?? true,
    tuning: options.tuning,
  })
  picker.classList.add('race-preparation-picker')
  const sections = element('div', 'race-preparation-sections')
  sections.append(...options.sections)
  columns.append(picker, sections)
  body.append(columns)
  return { picker, metadata }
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
