import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import type { QuestLedger } from '@/domain/progression/quests'
import { CAR_IDS } from '@/domain/carId'
import { getCarPaint } from '@/domain/progression/carPaint'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

/** An opt-in development preview, not a second production economy. */
export function createCloudProgressPanel(client: CloudProgressPort, local: QuestLedger | undefined, syncDevice?: (recoverMissing?: boolean) => Promise<string>, disableDeviceSync?: () => void): HTMLElement {
  const root = element('section', 'quest-view')
  let account: CloudAccount | undefined = client.snapshot()
  let busy = false
  let error = ''
  let syncStatus = ''
  function run(operation: () => Promise<void>): void {
    if (busy) return
    busy = true
    error = ''
    render()
    void operation().catch((cause: unknown) => {
      account = client.snapshot()
      error = cause instanceof Error ? cause.message : 'Cloud progression unavailable.'
    }).finally(() => {
      busy = false
      render()
    })
  }
  function render(): void {
    root.replaceChildren(element('h3', 'quest-period-title', 'Cloud account'),
      element('p', 'quest-reset', 'Optional Google account. Your device’s offline paints and quests remain separate.'))
    const action = (label: string, id: string, operation: () => Promise<void>) => {
      const control = createMenuAction(label, id, () => run(operation))
      control.disabled = busy
      root.append(control)
    }
    if (busy) root.append(element('p', 'quest-reset', 'Connecting…'))
    if (error) {
      const message = element('p', 'modal-subtitle', error)
      message.setAttribute('role', 'alert')
      root.append(message)
    }
    action(account ? 'Switch Google account' : 'Sign in with Google', 'cloud-google-sign-in', async () => { disableDeviceSync?.(); syncStatus = ''; account = undefined; account = await client.signIn() })
    if (busy) return
    if (!account) {
      if (client.canRestore?.() && client.restore) {
        action('Reconnect Google account', 'cloud-reconnect', async () => { account = await client.restore?.() })
        action('Forget remembered account', 'cloud-forget', async () => { disableDeviceSync?.(); await client.signOut() })
      }
      return
    }
    action(account.authOnly ? 'Verify account' : 'Sync cloud inventory', 'cloud-refresh', async () => { account = await client.refresh() })
    action('Sign out', 'cloud-sign-out', async () => {
      disableDeviceSync?.()
      syncStatus = ''
      account = undefined
      await client.signOut()
    })
    if (account.authOnly) {
      root.append(element('p', 'quest-reset', 'Google account verified. Cloud inventory and synchronization remain disabled.'))
      return
    }
    if (!account.progress) {
      const accountId = element('input', 'name-input')
      accountId.readOnly = true
      accountId.value = account.userId
      accountId.setAttribute('aria-label', 'Verified Google account ID')
      accountId.addEventListener('focus', () => accountId.select())
      root.append(element('p', 'quest-reset', 'Verified Google account ID (for migration authorization)'), accountId)
      root.append(element('p', 'quest-reset', 'Import your current cans and acquired paints once. Existing local data will not be deleted. Unverified quest progress is not imported.'))
      if (!local) root.append(element('p', 'quest-reset', 'Local inventory unavailable. Resolve the local save error before initializing.'))
      else if (account.legacyImportAllowed) action('Import local paints once', 'cloud-import', async () => { account = await client.initialize(local) })
      else root.append(element('p', 'quest-reset', 'Legacy import is not yet authorized for this account. Your local collection is unchanged. Sync cloud inventory after authorization.'))
      if (local && local.balance === 0 && CAR_IDS.every(car => getCarPaint(local.paintGarage, car).owned.length === 0)) {
        root.append(element('p', 'quest-reset', 'Creating an empty inventory permanently closes legacy import for this account.'))
        action('Create empty cloud inventory', 'cloud-create-empty', async () => { account = await client.initialize() })
      }
      return
    }
    if (account.trackBackupsAllowed && syncDevice) {
      root.append(element('p', 'quest-reset', 'Sync this device’s saved tracks and, when enabled, personal race records and ghosts to this Google account. Local edits are retained on conflict. Automatic sync follows on returning home.'))
      action('Sync device data', 'cloud-device-sync', async () => { syncStatus = await syncDevice() })
      action('Recover missing cloud data', 'cloud-device-recover', async () => { syncStatus = await syncDevice(true) })
      if (disableDeviceSync) action('Disable automatic device sync', 'cloud-device-sync-disable', async () => { disableDeviceSync(); syncStatus = 'Automatic device sync disabled.' })
      if (syncStatus) root.append(element('p', 'quest-reset', syncStatus))
    }
    root.append(element('p', 'quest-reset', 'Cloud inventory loaded · revision ' + account.progress.revision + '. Your paints and outfits are available in Garage. Cloud rewards are shown in Quests.'))
  }
  render()
  if (account) run(async () => { account = await client.refresh() })
  else if (client.canRestore?.() && client.restore) run(async () => { account = await client.restore?.() })
  return root
}
