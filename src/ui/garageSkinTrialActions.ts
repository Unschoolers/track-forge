import type { AppSnapshot } from '@/application/appState'
import { skinTrialAvailable } from '@/application/race/raceSetup'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { CarId } from '@/domain/model'
import { matchesVehicleSkin, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import type { UiControllerPort } from './uiHostPorts'

/** Owner's temporary previews are separate from the garage equipment mutation. */
export function garageSkinTrialActions(state: AppSnapshot, controller: UiControllerPort, cloud: CloudProgressPort | undefined, signal: AbortSignal) {
  const owner = cloud?.snapshot()?.userId
  const epoch = cloud?.accountEpoch?.()
  if (!cloud || !owner || !cloud.snapshot()?.cupPracticeAllowed || !skinTrialAvailable(state)) return {}
  const assertCurrent = (actionSignal?: AbortSignal) => {
    const account = cloud.snapshot()
    if (signal.aborted || actionSignal?.aborted || account?.userId !== owner || !account.cupPracticeAllowed ||
      cloud.accountEpoch?.() !== epoch || !skinTrialAvailable(controller.snapshot())) throw new Error('The owner garage is no longer open.')
  }
  return {
    async previewCatalog(actionSignal?: AbortSignal) {
      assertCurrent(actionSignal)
      const items = await cloud.vehicleSkinCatalog?.(actionSignal ?? signal) ?? []
      assertCurrent(actionSignal)
      return items
    },
    async testDrive(car: CarId, skin: VehicleSkinId, actionSignal?: AbortSignal) {
      assertCurrent(actionSignal)
      if (!matchesVehicleSkin(skin, car)) throw new Error('This body is for a different car.')
      await loadStudioSkin(skin)
      assertCurrent(actionSignal)
      controller.dispatch({ type: 'test-drive-skin', car, skin })
    },
  }
}
