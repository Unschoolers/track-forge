import type { AppSnapshot } from '@/application/appState'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import { CAR_SPECS } from '@/domain/config'
import type { CarId } from '@/domain/model'
import type { ArcadeBuild } from '@/domain/playground/arcade'
import { playerTuningForBuild, playerTuningLabel } from '@/domain/race/playerTuning'
import { createCarPicker, updateCarPicker } from '@/ui/components/carPicker'
import { element } from '@/ui/dom'

export function buildLabel({ car, playerTuning }: ArcadeBuild) {
  return `${CAR_SPECS[car].name} · ${playerTuning ? playerTuningLabel(playerTuning) : 'Stock'}`
}

export function arcadeGarage(state: AppSnapshot, initial: CarId, select: (car: CarId) => void) {
  const options = { showSummary: false, appearances: raceShopAppearances(state) }
  const tune = element('small', 'arcade-tune')
  tune.setAttribute('aria-live', 'polite')
  const picker = createCarPicker(initial, car => {
    updateCarPicker(picker, car, options)
    describeBuild(car)
    select(car)
  }, options)
  function describeBuild(car: CarId) {
    const playerTuning = playerTuningForBuild(car, state.preferences.playerBuilds?.[car])
    tune.textContent = buildLabel({ car, ...(playerTuning ? { playerTuning } : {}) })
  }
  describeBuild(initial)
  picker.classList.add('arcade-garage')
  picker.setAttribute('aria-label', 'Choose your car')
  picker.append(tune)
  return picker
}
