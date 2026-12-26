import type { AppSnapshot } from '@/application/appState'
import { raceShopAppearance } from '@/application/race/raceShopAppearance'
import type { CarId } from '@/domain/model'
import { createGarageShortcut } from '@/ui/components/racePreparationLayout'
import { createSelectedRaceCar } from '@/ui/components/selectedRaceCar'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { createGhostToggle } from './ghostVisibilityToggle'

export interface PreparationActions {
  readonly garage?: () => void
  readonly showGhost?: (visible: boolean) => void
}

export function preparationCar(state: AppSnapshot, car: CarId, garage?: () => void) {
  const showcase = createSelectedRaceCar()
  if (garage) {
    const shortcut = createGarageShortcut(garage)
    shortcut.prepend(createHomeNavigationIcon('garage'))
    showcase.element.append(shortcut)
  }
  showcase.update(raceShopAppearance(state, car))
  return showcase
}

export function preparationGhost(state: AppSnapshot, change: (visible: boolean) => void) {
  const row = createGhostToggle(state.preferences.showGhost, () =>
    change(row.querySelector('button')?.getAttribute('aria-pressed') !== 'true'))
  row.classList.add('prep-ghost')
  const description = row.querySelector('.setting-description')
  if (description) description.textContent = 'Hiding the car keeps the time to beat.'
  return row
}

// A visibility change must not rebuild the Cup picker and lose an unsubmitted rival.
export function syncPreparationGhost(root: HTMLElement, state: AppSnapshot): boolean {
  const toggle = root.querySelector<HTMLButtonElement>('.prep-ghost button')
  if (!toggle) return false
  const visible = state.preferences.showGhost !== false
  toggle.classList.toggle('active', visible)
  toggle.setAttribute('aria-pressed', String(visible))
  const label = toggle.lastChild
  if (label?.nodeType === Node.TEXT_NODE) label.textContent = visible ? 'ON' : 'OFF'
  return true
}

export function refreshCupGhost(root: HTMLElement, previous: AppSnapshot | undefined, state: AppSnapshot): boolean {
  return state.overlay.type === 'cup' && previous?.overlay === state.overlay &&
    previous.preferences.showGhost !== state.preferences.showGhost && syncPreparationGhost(root, state)
}

export function showPreviewGhost(preferences: AppSnapshot['preferences'], time: number | null): boolean {
  return preferences.showGhost !== false && preferences.raceMode === 'ghost' && time !== null && Number.isFinite(time) && time > 0
}
