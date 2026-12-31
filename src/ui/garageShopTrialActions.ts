import type { AppCommand, AppSnapshot, GarageDriftDraft } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { shopTrialAvailable } from '@/application/race/shopTrial'
import { readShopTrialConfig } from '@/application/race/shopTrialConfig'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import type { UiControllerPort } from './uiHostPorts'

type TrialAccount = Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'shop'>

/** Public test drives never need access to the owner's draft skin catalog. */
export function garageShopTrialActions(
  state: AppSnapshot, controller: Pick<UiControllerPort, 'snapshot' | 'dispatch' | 'testDriveShop'>,
  cloud: TrialAccount | undefined, lifetime: AbortSignal,
) {
  const loadShopTrialConfig = () => readShopTrialConfig(cloud)
  if (!shopTrialAvailable(state)) {
    return { loadShopTrialConfig, shopTrialUnavailable: 'Open the Garage from Home to test drive this look.' }
  }
  const account = cloud?.snapshot()?.userId
  const accountEpoch = cloud?.accountEpoch?.()
  const assertActive = (signal: AbortSignal) => {
    if (signal.aborted || lifetime.aborted || cloud?.snapshot()?.userId !== account ||
        cloud?.accountEpoch?.() !== accountEpoch || !shopTrialAvailable(controller.snapshot())) {
      throw new Error('Garage changed. Reopen this preview to test drive it.')
    }
  }
  return {
    loadShopTrialConfig,
    async shopTestDrive(appearance: ShopAppearance, draft: PlayerBuilds, signal: AbortSignal, driftDraft?: GarageDriftDraft) {
      assertActive(signal)
      if (appearance.skin) {
        await loadStudioSkin(appearance.skin)
        assertActive(signal)
      }
      const command: Extract<AppCommand, { type: 'test-drive-shop' }> = { type: 'test-drive-shop', appearance, draft, ...(driftDraft ? { driftDraft } : {}), accountEpoch }
      if (controller.testDriveShop) await controller.testDriveShop(command, signal)
      else controller.dispatch(command)
    },
  }
}
