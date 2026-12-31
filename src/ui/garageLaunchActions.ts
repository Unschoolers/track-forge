import { allowsDriftTuning } from '@/application/race/garageTuning'
import type { DriftTuningOptions } from './modals/garageTuningDraft'
import type { AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { garageShopTrialActions } from './garageShopTrialActions'
import { garageSkinTrialActions } from './garageSkinTrialActions'
import type { UiControllerPort } from './uiHostPorts'

type Garage = Extract<AppSnapshot['overlay'], { type: 'garage' }>

export function garageDriftOptions(state: AppSnapshot, overlay: Garage): DriftTuningOptions | undefined {
  if (!allowsDriftTuning(state, overlay)) return undefined
  return { initial: overlay.returnTo === 'drift' ? 'drift' : 'race', saved: state.preferences.driftBuilds, draft: overlay.driftDraft }
}

export function garageRematchMode(overlay: Garage) {
  if (overlay.tunedCup) return 'weekly-cup-tuned'
  if (overlay.stockCup) return 'weekly-cup-stock'
  if (overlay.returnTo === 'cup') return 'weekly-cup'
  return overlay.returnTo === 'pause' ? 'pause' : overlay.returnTo === 'results'
}

export function garageLaunchActions(state: AppSnapshot, overlay: Garage, controller: UiControllerPort,
  cloud: CloudProgressPort | undefined, signal: AbortSignal) {
  const { weeklyCup } = overlay
  if (overlay.returnTo === 'cup') {
    return weeklyCup ? { raceAgain: () => controller.dispatch({ type: 'start-weekly-cup', week: weeklyCup.week }) } : {}
  }
  return {
    ...garageSkinTrialActions(state, controller, cloud, signal),
    ...garageShopTrialActions(state, controller, cloud, signal),
    raceAgain: () => controller.dispatch({ type: 'garage-race-again' }),
  }
}
