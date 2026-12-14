import type { CloudAccount, CloudProgressPort, CloudSyncInfo } from '@/application/progression/cloudProgress'
import type { QuestLedger } from '@/domain/progression/quests'
import { saveJsonFile } from '@/infrastructure/export/trackExport'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { hasCloudSyncFailure, hasPendingCloudSync } from '@/ui/components/cloudSyncStatus'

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

function redactDiagnosticText(value: string | null | undefined): string | null {
  return value?.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/[\w-]{20,}\.[\w-]{20,}\.[\w-]{20,}/g, '[redacted token]')
    .slice(0, 1000) ?? null
}

function diagnosticAccountFields(account: CloudAccount | undefined, client: CloudProgressPort) {
  return {
    connected: Boolean(account), remembered: Boolean(client.canRestore?.()),
    authOnly: account?.authOnly ?? false,
    inventoryRevision: account?.progress?.revision ?? null,
    legacyImportAllowed: account?.legacyImportAllowed ?? false,
    trackBackupsAllowed: account?.trackBackupsAllowed ?? false,
    personalRecordsAllowed: account?.personalRecordsAllowed ?? false,
    connection: client.connectionDiagnostics?.() ?? null,
  }
}

function diagnosticSyncFields(info: CloudSyncInfo | undefined) {
  const sync = info ?? {}
  const { enabled = false, pendingActivities = null, pendingRewards = null, rewardIntegrity = null,
    startupFollowupPending = false, lastPause = null, phase = null, errorPhase = null,
    phaseDurationsMs = {}, lastAttempt = null, lastSuccess = null, personalSyncDiagnostics = null } = sync as Partial<CloudSyncInfo>
  return { automaticSync: enabled, pendingActivities, pendingRewards, rewardIntegrity,
    startupFollowupPending, lastPause, phase, errorPhase, phaseDurationsMs, lastAttempt, lastSuccess, personalSyncDiagnostics }
}

function diagnosticFailureFields(client: CloudProgressPort, info: CloudSyncInfo | undefined,
  error: string, result: string) {
  const lastAccountFailure = client.connectionDiagnostics?.()?.lastAccountFailure
  const accountFailure = lastAccountFailure
    ? `Account request failed: ${lastAccountFailure.route} (${lastAccountFailure.status ?? 'network error'})`
    : null
  return {
    lastError: redactDiagnosticText(error || info?.lastError || accountFailure),
    lastResult: redactDiagnosticText(result || info?.lastResult),
  }
}

function createCloudDiagnosticsReport(account: CloudAccount | undefined, client: CloudProgressPort,
  info: CloudSyncInfo | undefined, error: string, result: string) {
  return {
    format: 'trackforge-cloud-diagnostics', version: 1, capturedAt: new Date().toISOString(),
    buildRun: import.meta.env.VITE_TRACKFORGE_BUILD_RUN ?? null,
    buildAttempt: import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT ?? null,
    online: navigator.onLine,
    ...diagnosticAccountFields(account, client),
    ...diagnosticSyncFields(info),
    ...diagnosticFailureFields(client, info, error, result),
  }
}

function accountStatus(account: CloudAccount | undefined, client: CloudProgressPort,
  info: CloudSyncInfo | undefined, { error, busy, syncAvailable }: { error: string; busy: boolean; syncAvailable: boolean }): string {
  const connected = Boolean(account)
  const connection = client.connectionDiagnostics?.()
  const reconnect = client.requiresReconnect?.() ?? false
  const failed = hasCloudSyncFailure(info, connection, error)
  const setup = needsSyncSetup(account, syncAvailable, info)
  const scheduled = isSyncScheduled(info)
  if (busy || info?.busy) return connected && !busy ? 'Connected · Syncing data…' : 'Synchronizing…'
  if (!account) return disconnectedStatus(connection, failed, reconnect)
  if (reconnect) return 'Connected · Reconnect required'
  return connectedStatus(account, info, failed, setup, scheduled)
}

function needsSyncSetup(account: CloudAccount | undefined, syncAvailable: boolean, info: CloudSyncInfo | undefined): boolean {
  return Boolean(account?.trackBackupsAllowed && account.progress && syncAvailable && !info?.enabled)
}

function isSyncScheduled(info: CloudSyncInfo | undefined): boolean {
  return Boolean(info?.startupFollowupPending && info.pendingActivities === 0 &&
    !info.pendingRewards && !info.rewardIntegrity?.pending && info.lastSuccess != null)
}

function accountServerUnavailable(connection: ReturnType<NonNullable<CloudProgressPort['connectionDiagnostics']>> | undefined): boolean {
  const status = connection?.lastAccountFailure?.status
  return status === null || status === 404 || status === 429 || (status ?? 0) >= 500
}

function disconnectedStatus(connection: ReturnType<NonNullable<CloudProgressPort['connectionDiagnostics']>> | undefined,
  failed: boolean, reconnect: boolean): string {
  if (accountServerUnavailable(connection)) return 'Cloud server temporarily unavailable'
  if (connection?.restorePending && !failed) return 'Connection scheduled'
  if (reconnect) return 'Reconnect required'
  return failed ? 'Disconnected · Connection failed' : 'Disconnected'
}

function connectedStatus(account: CloudAccount, info: CloudSyncInfo | undefined,
  failed: boolean, setup: boolean, scheduled: boolean): string {
  if (failed) return 'Connected · Sync failed'
  if (!account.progress) return 'Connected · Setup required'
  if (setup) return 'Connected · Sync not enabled'
  if (scheduled) return 'Connected · Sync scheduled'
  if (hasPendingCloudSync(info)) return 'Connected · Pending sync'
  return info?.lastSuccess != null ? 'Connected · Synced' : 'Connected'
}

export function createCloudProgressPanel(client: CloudProgressPort, _local: QuestLedger | undefined,
  syncDevice?: (recoverMissing?: boolean) => Promise<string>, { disableDeviceSync, syncInfo, subscribeSync, registerCleanup, enableDeviceSync }: {
    disableDeviceSync?: (() => void) | undefined
    syncInfo?: (() => CloudSyncInfo) | undefined
    subscribeSync?: ((listener: () => void) => () => void) | undefined
    registerCleanup?: ((cleanup: () => void) => void) | undefined
    enableDeviceSync?: ((owner: string) => void) | undefined
  } = {}): HTMLElement {
  const root = element('section', 'cloud-account')
  let account: CloudAccount | undefined = client.snapshot()
  let busy = false
  let controlsDisabled = false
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
    return createCloudDiagnosticsReport(account, client, info, error, result)
  }
  const action = (parent: HTMLElement, label: string, id: string, operation: () => Promise<void>, preserveError = false) => {
    const control = createMenuAction(label, id, () => run(operation, preserveError))
    control.disabled = controlsDisabled
    parent.append(control)
  }
  function createAccountHeader(status: string, syncing: boolean, failed: boolean, { connected, reconnect, serverUnavailable }: {
    connected: boolean
    reconnect: boolean
    serverUnavailable: boolean
  }): HTMLElement {
    const row = element('div', 'cloud-account-row')
    const identity = element('div', 'cloud-account-identity')
    identity.append(element('h3', 'cloud-account-title', 'Google account'))
    const line = element('p', 'cloud-account-status', status)
    line.dataset.status = syncing ? 'busy' : failed || reconnect || serverUnavailable ? 'error' :
      status === 'Connected · Synced' ? 'synced' : connected ? 'connected' : 'offline'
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
    return row
  }
  function appendAccountActions(menu: HTMLElement,
    connected: boolean, failed: boolean, { reconnect, serverUnavailable, restorePending, setup }: {
      reconnect: boolean
      serverUnavailable: boolean
      restorePending: boolean
      setup: boolean
    }): void {
    appendDisconnectAction(menu, connected)
    appendDeletionAction(menu)
    appendReconnectAction(menu, reconnect, serverUnavailable || restorePending)
    appendSignInAction(menu, connected, reconnect)
    appendSyncAction(menu, connected, failed, reconnect, setup)
    appendDiagnosticsLinks(menu)
  }
  function appendDisconnectAction(menu: HTMLElement, connected: boolean): void {
    if (connected) action(menu, 'Disconnect', 'cloud-sign-out', async () => {
      disableDeviceSync?.()
      result = ''
      await client.signOut()
    })
  }
  function appendDeletionAction(menu: HTMLElement): void {
    if (!account?.accountDeletionAllowed || !client.requestAccountDeletion) return
    action(menu, 'Request account deletion', 'cloud-delete-account', async () => {
      if (!window.confirm('Permanently delete your Track Forge cloud progress, rewards, synced data and leaderboard entries? Your Google account and device-only saves are not deleted.')) return
      await client.requestAccountDeletion?.()
      disableDeviceSync?.()
      deletionStatus = 'Account deletion requested.'
      try { await client.signOut() }
      catch { deletionStatus += ' Sign out on this device before using cloud features again.' }
    })
  }
  function appendReconnectAction(menu: HTMLElement, reconnect: boolean, retryConnection: boolean): void {
    if (!reconnect || !client.reconnect) return
    action(menu, retryConnection ? 'Retry connection' : 'Reconnect', 'cloud-reconnect', async () => {
      await client.reconnect?.()
      if (syncInfo?.().enabled && syncDevice) result = await syncDevice()
    })
  }
  function appendSignInAction(menu: HTMLElement, connected: boolean, reconnect: boolean): void {
    if (connected || reconnect) return
    if (enableDeviceSync) menu.append(element('p', 'modal-subtitle', 'Connecting enables private sync of this device’s tracks, records and ghosts. You can disable automatic sync in Diagnostics.'))
    action(menu, enableDeviceSync ? 'Connect & sync' : 'Connect', 'cloud-google-sign-in', async () => {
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
  function appendSyncAction(menu: HTMLElement, connected: boolean,
    failed: boolean, reconnect: boolean, setup: boolean): void {
    if (!connected || reconnect || (!failed && !setup)) return
    action(menu, setup ? 'Enable sync' : 'Sync', 'cloud-device-sync', async () => {
      if (setup && !window.confirm('Synchronize this device’s saved tracks, records and ghosts with this Google account?')) return
      if (syncDevice) result = await syncDevice()
      else await client.refresh()
    })
  }
  function appendDiagnosticsLinks(menu: HTMLElement): void {
    if (account && !account.authOnly && !account.progress) menu.append(createMenuAction('Complete setup', 'cloud-complete-setup', openDiagnostics))
    menu.append(createMenuAction('Diagnostics', 'cloud-diagnostics', openDiagnostics))
    function openDiagnostics(): void {
      menuOpen = false
      diagnosticsOpen = true
      render()
    }
  }
  function appendRewardDetails(panel: HTMLElement, data: ReturnType<typeof report>): void {
    if (data.pendingRewards === null && !data.rewardIntegrity) return
    const rewards = data.rewardIntegrity
    panel.append(element('h4', 'setup-label', 'Reward integrity'),
      element('p', 'modal-subtitle', 'Queued on device: ' + (data.pendingRewards ?? 'unknown') +
        ' · Pending on server: ' + (rewards ? rewards.pending + (rewards.pendingMore ? '+' : '') : 'not checked')))
    if (!rewards) return
    panel.append(element('p', 'modal-subtitle', `${rewards.sampled} recent entitlements · ${rewards.recovered} recovered in last sync · ${rewards.failed} failed`))
    for (const reward of rewards.recent.slice(0, 10)) panel.append(element('p', 'modal-subtitle',
      reward.label + ' · ' + reward.status + ' · ' + new Date(reward.recordedAt).toISOString().slice(0, 10) +
      (reward.lastFailure ? ` · ${reward.lastFailure} (${reward.attempts} attempts)` : '')))
  }
  function appendRecoveryActions(panel: HTMLElement, info: CloudSyncInfo | undefined): void {
    if (!account?.trackBackupsAllowed || !account.progress || !syncDevice) return
    action(panel, 'Recover missing cloud data', 'cloud-device-recover', async () => { result = await syncDevice(true) })
    if (info?.enabled && disableDeviceSync) action(panel, 'Disable automatic sync', 'cloud-device-sync-disable', async () => {
      disableDeviceSync()
      result = ''
    })
  }
  function appendCloudSetup(panel: HTMLElement): void {
    if (!account || account.authOnly || account.progress) return
    const accountId = element('input', 'name-input')
    accountId.readOnly = true
    accountId.value = account.userId
    accountId.setAttribute('aria-label', 'Verified Google account ID')
    accountId.addEventListener('focus', () => accountId.select())
    panel.append(accountId)
    panel.append(element('p', 'modal-subtitle', 'Rewards require an online Google account. Local wallets are no longer imported.'))
    action(panel, 'Create cloud inventory', 'cloud-create-empty', async () => { await client.initialize() })
  }
  function createDiagnosticsPanel(info: CloudSyncInfo | undefined): HTMLElement {
    const panel = createUiSurface('section', 'cloud-account-diagnostics', 'dense')
    panel.append(element('h4', 'setup-label', 'Cloud diagnostics'))
    const data = report(info)
    appendRewardDetails(panel, data)
    panel.append(element('p', 'modal-subtitle', 'Export a report to help investigate cloud problems.'))
    action(panel, 'Export diagnostics', 'cloud-export-diagnostics', async () => {
      if (!await saveJsonFile({ filename: `trackforge-cloud-diagnostics-${Date.now()}.json`, content: JSON.stringify(report(syncInfo?.()), null, 2) })) {
        throw new Error('Could not export cloud diagnostics.')
      }
    }, true)
    appendRecoveryActions(panel, info)
    if (!account && client.canRestore?.()) action(panel, 'Forget remembered account', 'cloud-forget', async () => {
      disableDeviceSync?.()
      await client.signOut()
    })
    appendCloudSetup(panel)
    if (data.lastError) panel.append(element('p', 'modal-subtitle', 'A cloud operation failed. The report contains the error details.'))
    const details = element('details')
    details.append(element('summary', undefined, 'Technical details'), element('pre', 'cloud-account-report', JSON.stringify(data, null, 2)))
    panel.append(details)
    panel.append(createMenuAction('Close diagnostics', 'cloud-close-diagnostics', () => {
      diagnosticsOpen = false
      render()
    }))
    return panel
  }
  function appendDeletionMessage(): void {
    if (!deletionStatus) return
    const message = element('p', 'modal-subtitle', deletionStatus)
    message.setAttribute('role', 'status')
    root.append(message)
  }
  function renderAccountActions(info: CloudSyncInfo | undefined): void {
    if (!menuOpen) return
    const connected = Boolean(account)
    const connection = client.connectionDiagnostics?.()
    const failed = hasCloudSyncFailure(info, connection, error)
    const reconnect = client.requiresReconnect?.() ?? false
    const serverUnavailable = !connected && accountServerUnavailable(connection)
    const restorePending = !connected && connection?.restorePending === true
    const setup = needsSyncSetup(account, Boolean(syncDevice), info)
    const menu = element('div', 'cloud-account-actions')
    appendAccountActions(menu, connected, failed, { reconnect, serverUnavailable, restorePending, setup })
    root.append(menu)
  }
  function renderDiagnostics(info: CloudSyncInfo | undefined): void {
    if (diagnosticsOpen) root.append(createDiagnosticsPanel(info))
  }
  function render(): void {
    if (disposed) return
    account = client.snapshot()
    const info = syncInfo?.()
    const connected = Boolean(account)
    const syncing = busy || Boolean(info?.busy)
    controlsDisabled = syncing
    const connection = client.connectionDiagnostics?.()
    const failed = hasCloudSyncFailure(info, connection, error)
    const reconnect = client.requiresReconnect?.() ?? false
    const serverUnavailable = !connected && accountServerUnavailable(connection)
    const status = accountStatus(account, client, info, { error, busy, syncAvailable: Boolean(syncDevice) })
    // A scheduled automatic restore is pending work, not a failed reconnect.
    const reconnectRequired = reconnect && !connection?.restorePending
    root.replaceChildren(createAccountHeader(status, syncing, failed, { connected, reconnect: reconnectRequired, serverUnavailable }))
    appendDeletionMessage()
    renderAccountActions(info)
    renderDiagnostics(info)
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
