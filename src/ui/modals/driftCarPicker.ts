import { CAR_IDS, type CarId } from '@/domain/model'
import type { AppSnapshot } from '@/application/appState'
import { createPreparationCarPicker } from '@/ui/components/racePreparationLayout'
import type { UiControllerPort } from '@/ui/uiHostPorts'

function driftIndicators(state: AppSnapshot, course: string) {
  const bests = state.career?.progress.driftMastery?.[course]?.soloBests
  return { masteredCars: CAR_IDS.filter(car => bests?.[car]), masteryLabel: 'Verified Drift finish with this car' }
}

export function driftCarPicker(initial: CarId, course: string, controller: Pick<UiControllerPort, 'dispatch' | 'snapshot'>,
  selected: (car: CarId) => void) {
  const state = controller.snapshot()
  const picker = createPreparationCarPicker(initial, state, {
    discipline: 'drift',
    select: car => {
      update(car, controller.snapshot())
      selected(car)
    },
    garage: {
      tune: { action: 'drift-tune', activate: car => controller.dispatch({ type: 'tune-drift', car }) },
      appearance: { action: 'drift-appearance', activate: car => controller.dispatch({ type: 'appearance-drift', car }) },
    },
  }, driftIndicators(state, course))

  function update(car: CarId, snapshot: AppSnapshot) {
    picker.update(car, snapshot, driftIndicators(snapshot, course))
  }
  return { ...picker, update }
}
