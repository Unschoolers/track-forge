import type { CloudAccount, CloudProgressPort, CloudSyncInfo } from '@/application/progression/cloudProgress'
import type { QuestLedger } from '@/domain/progression/quests'
import { saveJsonFile } from '@/infrastructure/export/trackExport'
import { button, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

function accountIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.7')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', 'M20 21a8 8 0 0 0-16 0 M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8')
  svg.append(path)
  return svg
}

export function createCloudProgressPanel(client: CloudProgressPort, _local: QuestLedger | undefined,
  syncDevice?: (recoverMissing?: boolean) => Promise<string>, disableDeviceSync?: () => void,
  syncInfo?: () => CloudSyncInfo, subscribeSync?: (listener: () => void) => () => void,
  registerCleanup?: (cleanup: () => void) => void, enableDeviceSync?: (owner: string) => void): HTMLElement {
  const root = element('section', 'cloud-account')
  let account: CloudAccount | undefined = client.snapshot()
  let busy = false
  let error = ''
  let result = ''
  let deletionStatus = ''
  let menuOpen = false
  let diagnosticsOpen = false
  let disposed = false
  function run(operation: () => Promise<void>, preserveError = false): void {
    if (busy) return
    menuOpen = false
    busy = true
    if (!preserveError) error = ''
    render()
    void operation().catch((cause: unknown) => {
      account = client.snapshot()
      error = cause instanceof Error ? cause.message : 'Cloud progression unavailable.'
    }).finally(() => {
      busy = false
      render()
    })
  }
  function report(info: CloudSyncInfo | undefined) {
    const redact = (value: string | null | undefined) => value?.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/g, '[redacted token]').slice(0, 1000) ?? null
    return {
      format: 'trackforge-cloud-diagnostics', version: 1, capturedAt: new Date().toISOString(),
      buildRun: import.meta.env.VITE_TRACKFORGE_BUILD_RUN ?? null,
      buildAttempt: import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT ?? null,
      connected: Boolean(account), remembered: Boolean(client.canRestore?.()),
      online: navigator.onLine, authOnly: account?.authOnly ?? false,
      inventoryRevision: account?.progress?.revision ?? null,
      legacyImportAllowed: account?.legacyImportAllowed ?? false,
      trackBackupsAllowed: account?.trackBackupsAllowed ?? false,
      personalRecordsAllowed: account?.personalRecordsAllowed ?? false,
      automaticSync: info?.enabled ?? false, pendingActivities: info?.pendingActivities ?? null,
      pendingRewards: info?.pendingRewards ?? null, rewardIntegrity: info?.rewardIntegrity ?? null,
      connection: client.connectionDiagnostics?.() ?? null,
      startupFollowupPending: info?.startupFollowupPending ?? false,
      lastPause: info?.lastPause ?? null,
      phase: info?.phase ?? null, errorPhase: info?.errorPhase ?? null, phaseDurationsMs: info?.phaseDurationsMs ?? {},
      lastAttempt: info?.lastAttempt ?? null, lastSuccess: info?.lastSuccess ?? null,
      lastError: redact(error || info?.lastError || (client.connectionDiagnostics?.()?.lastAccountFailure
        ? 'Account request failed: ' + client.connectionDiagnostics?.()?.lastAccountFailure?.route + ' (' +
          (client.connectionDiagnostics?.()?.lastAccountFailure?.status ?? 'network error') + ')' : null)), lastResult: redact(result || info?.lastResult),
    }
  }
  function render(): void {
    if (disposed) return
    account = client.snapshot()
    const info = syncInfo?.()
    const failed = Boolean(error || info?.lastError)
    const setup = Boolean(account?.trackBackupsAllowed && account.progress && syncDevice && !info?.enabled)
    const connected = Boolean(account)
    const reconnect = client.requiresReconnect?.() ?? false
    const syncing = busy || Boolean(info?.busy)
    const connection = client.connectionDiagnostics?.()
    const accountFailure = connection?.lastAccountFailure
    const restorePending = !connected && connection?.restorePending === true
    const serverUnavailable = !connected && (accountFailure?.status === null || accountFailure?.status === 404 || accountFailure?.status === 429 ||
      (accountFailure?.status ?? 0) >= 500)
    const scheduled = Boolean(info?.startupFollowupPending && info.pendingActivities === 0 && !info.pendingRewards && !info.rewardIntegrity?.pending && info.lastSuccess != null)
    const status = syncing ? (connected && !busy ? 'Connected · Syncing data…' : 'Synchronizing…') : serverUnavailable ? 'Cloud server temporarily unavailable' : restorePending ? 'Connection scheduled' : reconnect ? 'Reconnect required' : !connected
      ? (failed ? 'Disconnected · Connection failed' : 'Disconnected')
      : failed ? 'Connected · Sync failed'
        : !account?.progress ? 'Connected · Setup required'
          : setup ? 'Connected · Sync not enabled'
            : scheduled ? 'Connected · Sync scheduled'
              : info?.pendingActivities || info?.pendingRewards || info?.rewardIntegrity?.pending || info?.startupFollowupPending ? 'Connected · Pending sync'
              : info?.lastSuccess != null ? 'Connected · Synced' : 'Connected'
    const row = element('div', 'cloud-account-row')
    const identity = element('div', 'cloud-account-identity')
    identity.append(element('h3', 'cloud-account-title', 'Google account'))
    const line = element('p', 'cloud-account-status', status)
    line.dataset.status = syncing ? 'busy' : failed || reconnect || serverUnavailable ? 'error' : status === 'Connected · Synced' ? 'synced' : connected ? 'connected' : 'offline'
    line.setAttribute('role', 'status')
    identity.append(line)
    if (status === 'Connected · Sync scheduled') {
      identity.append(element('p', 'modal-subtitle', 'Automatic sync resumes at home when online.'))
    }
    const more = button('⋯', 'cloud-account-menu', () => {
      menuOpen = !menuOpen
      diagnosticsOpen = false
      render()
      root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')?.focus()
    }, 'cloud-account-more')
    more.setAttribute('aria-label', 'Google account actions')
    more.setAttribute('aria-expanded', String(menuOpen))
    more.disabled = busy
    row.append(accountIcon(), identity, more)
    root.replaceChildren(row)
    const action = (parent: HTMLElement, label: string, id: string, operation: () => Promise<void>, preserveError = false) => {
      const control = createMenuAction(label, id, () => run(operation, preserveError))
      control.disabled = syncing
      parent.append(control)
    }
    if (deletionStatus) {
      const message = element('p', 'modal-subtitle', deletionStatus)
      message.setAttribute('role', 'status')
      root.append(message)
    }
    if (menuOpen) {
      const menu = element('div', 'cloud-account-actions')
      if (connected) action(menu, 'Disconnect', 'cloud-sign-out', async () => {
        disableDeviceSync?.()
        result = ''
        await client.signOut()
      })
      if (account?.accountDeletionAllowed && client.requestAccountDeletion) action(menu, 'Request account deletion', 'cloud-delete-account', async () => {
        if (!window.confirm('Permanently delete your Track Forge cloud progress, rewards, synced data and leaderboard entries? Your Google account and device-only saves are not deleted.')) return
        await client.requestAccountDeletion?.()
        disableDeviceSync?.()
        deletionStatus = 'Account deletion requested.'
        try { await client.signOut() }
        catch { deletionStatus += ' Sign out on this device before using cloud features again.' }
      })
      if (reconnect && client.reconnect) action(menu, serverUnavailable || restorePending ? 'Retry connection' : 'Reconnect', 'cloud-reconnect', async () => {
        await client.reconnect?.()
        if (syncInfo?.().enabled && syncDevice) result = await syncDevice()
      })
      if (!connected && !reconnect) {
        if (enableDeviceSync) menu.append(element('p', 'modal-subtitle', 'Connecting enables private sync of this device’s tracks, records and ghosts. You can disable automatic sync in Diagnostics.'))
        action(menu, enableDeviceSync ? 'Connect & sync' : 'Connect', 'cloud-google-sign-in', async () => {
        // Reconnect a remembered account first; do not upload another account's data.
        if (client.canRestore?.()) {
          try { if (await client.restore?.()) return }
          catch (cause) { error = cause instanceof Error ? cause.message : 'Automatic sign-in failed.' }
        }
        disableDeviceSync?.()
        const connectedAccount = await client.signIn()
        if (connectedAccount.trackBackupsAllowed) enableDeviceSync?.(connectedAccount.userId)
        error = ''
        })
      }
      if (connected && !reconnect && (failed || setup)) action(menu, setup ? 'Enable sync' : 'Sync', 'cloud-device-sync', async () => {
        if (setup && !window.confirm('Synchronize this device’s saved tracks, records and ghosts with this Google account?')) return
        if (syncDevice) result = await syncDevice()
        else await client.refresh()
      })
      if (account && !account.authOnly && !account.progress) menu.append(createMenuAction('Complete setup', 'cloud-complete-setup', () => {
        menuOpen = false
        diagnosticsOpen = true
        render()
      }))
      menu.append(createMenuAction('Diagnostics', 'cloud-diagnostics', () => {
        menuOpen = false
        diagnosticsOpen = true
        render()
      }))
      root.append(menu)
    }
    if (diagnosticsOpen) {
      const panel = element('section', 'cloud-account-diagnostics')
      panel.append(element('h4', 'setup-label', 'Cloud diagnostics'))
      const data = report(info)
      if (data.pendingRewards !== null || data.rewardIntegrity) {
        const rewards = data.rewardIntegrity
        panel.append(element('h4', 'setup-label', 'Reward integrity'),
          element('p', 'modal-subtitle', 'Queued on device: ' + (data.pendingRewards ?? 'unknown') +
            ' · Pending on server: ' + (rewards ? rewards.pending + (rewards.pendingMore ? '+' : '') : 'not checked')))
        if (rewards) {
          panel.append(element('p', 'modal-subtitle', rewards.sampled + ' recent entitlements · ' + rewards.recovered + ' recovered in last sync · ' + rewards.failed + ' failed'))
          for (const reward of rewards.recent.slice(0, 10)) panel.append(element('p', 'modal-subtitle',
            reward.label + ' · ' + reward.status + ' · ' + new Date(reward.recordedAt).toISOString().slice(0, 10) +
            (reward.lastFailure ? ' · ' + reward.lastFailure + ' (' + reward.attempts + ' attempts)' : '')))
        }
      }
      panel.append(element('p', 'modal-subtitle', 'Export a report to help investigate cloud problems.'))
      action(panel, 'Export diagnostics', 'cloud-export-diagnostics', async () => {
        if (!await saveJsonFile({ filename: 'trackforge-cloud-diagnostics-' + Date.now() + '.json', content: JSON.stringify(report(syncInfo?.()), null, 2) })) {
          throw new Error('Could not export cloud diagnostics.')
        }
      }, true)
      if (account?.trackBackupsAllowed && account.progress && syncDevice) {
        action(panel, 'Recover missing cloud data', 'cloud-device-recover', async () => { result = await syncDevice(true) })
        if (info?.enabled && disableDeviceSync) action(panel, 'Disable automatic sync', 'cloud-device-sync-disable', async () => { disableDeviceSync(); result = '' })
      }
      if (!account && client.canRestore?.()) action(panel, 'Forget remembered account', 'cloud-forget', async () => { disableDeviceSync?.(); await client.signOut() })
      if (account && !account.authOnly && !account.progress) {
        const accountId = element('input', 'name-input')
        accountId.readOnly = true
        accountId.value = account.userId
        accountId.setAttribute('aria-label', 'Verified Google account ID')
        accountId.addEventListener('focus', () => accountId.select())
        panel.append(accountId)
        panel.append(element('p', 'modal-subtitle', 'Rewards require an online Google account. Local wallets are no longer imported.'))
        action(panel, 'Create cloud inventory', 'cloud-create-empty', async () => { await client.initialize() })
      }
      if (data.lastError) panel.append(element('p', 'modal-subtitle', 'A cloud operation failed. The report contains the error details.'))
      const details = element('details')
      details.append(element('summary', undefined, 'Technical details'), element('pre', 'cloud-account-report', JSON.stringify(data, null, 2)))
      panel.append(details)
      panel.append(createMenuAction('Close diagnostics', 'cloud-close-diagnostics', () => { diagnosticsOpen = false; render() }))
      root.append(panel)
    }
  }
  render()
  const unsubscribe = subscribeSync?.(render)
  registerCleanup?.(() => { disposed = true; unsubscribe?.() })
  // The controller owns scheduled sync; mounting Profile must not start a competing read.
  if (!syncInfo) {
    if (account && !client.requiresReconnect?.() && (client.needsRefresh?.() ?? true)) run(async () => { await client.refresh(undefined, false) })
  }
  return root
}
