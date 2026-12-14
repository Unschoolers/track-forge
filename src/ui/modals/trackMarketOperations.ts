import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { element } from '@/ui/dom'

export type MarketOperationRunner = (operation: (refreshCatalog: () => void) => Promise<void>, retainCatalog?: boolean) => void

export function createMarketOperations(overlay: HTMLElement, status: HTMLElement, current: () => boolean, render: () => void) {
  let busy = false
  const run = (operation: (refreshCatalog: () => void) => Promise<void>, retainCatalog = false) => {
    if (busy || !current()) return
    busy = true
    status.textContent = 'Connecting…'
    const busyButtons = retainCatalog ? [...overlay.querySelectorAll<HTMLButtonElement>('button')]
      .filter(button => !button.disabled && button.dataset.action !== 'close-dialog' && button.dataset.action !== 'market-back') : []
    if (retainCatalog) {
      for (const button of busyButtons) button.setAttribute('aria-disabled', 'true')
    } else render()
    let redraw = !retainCatalog
    void operation(() => { redraw = true }).catch((error: unknown) => { if (current()) status.textContent = errorMessage(error) })
      .finally(() => {
        busy = false
        if (!current()) return
        if (retainCatalog) busyButtons.forEach(button => { if (button.isConnected) button.removeAttribute('aria-disabled') })
        if (redraw) render()
      })
  }
  return { run, isBusy: () => busy }
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Track marketplace is unavailable.'
}

export function accountMessage(client: CloudProgressPort | undefined): string {
  return client?.snapshot()?.userId ? 'Marketplace unavailable for this account. Check your connection and app version.'
    : 'Sign in under Options → Profile to access the marketplace.'
}

export function statusLine(): HTMLParagraphElement {
  const status = element('p', 'market-status modal-subtitle')
  status.setAttribute('role', 'status')
  return status
}

export function marketAccountScope(overlay: HTMLElement, client: CloudProgressPort, owner: string) {
  const epoch = client.accountEpoch?.()
  const current = () => overlay.isConnected && client.snapshot()?.userId === owner &&
    client.snapshot()?.trackBackupsAllowed === true && client.accountEpoch?.() === epoch
  return { epoch, current }
}
