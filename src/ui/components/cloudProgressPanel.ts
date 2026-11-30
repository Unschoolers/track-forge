import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
import { claimableRewards, rewardCans, type QuestLedger } from '@/domain/progression/quests'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

/** An opt-in development preview, not a second production economy. */
export function createCloudProgressPanel(client: CloudProgressPort, local: QuestLedger | undefined): HTMLElement {
  const root = element('section', 'quest-view')
  let account: CloudAccount | undefined
  let busy = false
  let error = ''
  function run(operation: () => Promise<void>): void {
    if (busy) return
    busy = true
    error = ''
    render()
    void operation().catch((cause: unknown) => {
      error = cause instanceof Error ? cause.message : 'Cloud progression unavailable.'
    }).finally(() => {
      busy = false
      render()
    })
  }
  function render(): void {
    root.replaceChildren(element('h3', 'quest-period-title', 'Cloud account preview'),
      element('p', 'quest-reset', 'Experimental sign-in. Offline paints and quests are unchanged.'))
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
    action('Sign in with Google', 'cloud-google-sign-in', async () => { account = undefined; account = await client.signIn() })
    if (!account) return
    action(account.authOnly ? 'Verify account' : 'Refresh cloud inventory', 'cloud-refresh', async () => { account = await client.refresh() })
    action('Sign out', 'cloud-sign-out', async () => {
      account = undefined
      await client.signOut()
    })
    if (account.authOnly) {
      root.append(element('p', 'quest-reset', 'Google account verified. Cloud inventory and synchronization remain disabled.'))
      return
    }
    if (!account.progress) {
      root.append(element('p', 'quest-reset', 'Import your current cans and acquired paints once. Existing local data will not be deleted. Unverified quest progress is not imported.'))
      if (local) action('Import local paints once', 'cloud-import', async () => { account = await client.initialize(local) })
      else root.append(element('p', 'quest-reset', 'Local inventory unavailable. Import disabled.'))
      return
    }
    const { ledger } = account.progress
    root.append(createPaintCollection(ledger))
    for (const period of ['daily', 'weekly'] as const) {
      for (const reward of claimableRewards(ledger[period], period)) {
        action('Claim ' + rewardCans(period, reward) + ' cloud cans · ' + period + ' ' + reward,
          'cloud-claim-' + period + '-' + reward, async () => {
            account = await client.claim({ period, periodId: ledger[period].id, reward })
          })
      }
    }
  }
  render()
  return root
}
