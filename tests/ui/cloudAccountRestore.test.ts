import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { CloudProgressClient, type CloudProgressPort, type CloudSyncInfo, type CloudAccount, type CloudConnectionDiagnostics } from '@/application/progression/cloudProgress'
import { newQuestLedger } from '@/domain/progression/quests'
import * as nativeReleaseSource from '@/infrastructure/updates/androidRelease'
import * as physicsVersionSource from '@/infrastructure/updates/gamePhysicsVersion'
import { createCloudProgressPanel } from '@/ui/components/cloudProgressPanel'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

function mount(rememberedId: string | null) {
  let remembered = rememberedId
  const google = {
    requestCredential: vi.fn(async () => 'interactive'),
    requestAutomaticCredential: vi.fn(async () => 'automatic'),
    clearCredentialState: vi.fn(async () => undefined),
  }
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    userId: '1001', progress: null, authOnly: true,
  })))
  const client = new CloudProgressClient('https://game.example/api', google, transport, { mode: true, remembered: {
    read: () => remembered,
    write: userId => { remembered = userId; return true },
    clear: () => { remembered = null; return true },
  }, httpOptions: { sleep: async () => undefined } })
  const root = createCloudProgressPanel(client, undefined)
  document.body.append(root)
  return { root, client, google, transport }
}

it('offers explicit same-account reconnect to returning players without opening Google on mount', async () => {
  const { root, client, google } = mount('1001')
  expect(root.querySelector('[role="status"]')?.textContent).toBe('Reconnect required')
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(google.requestCredential).not.toHaveBeenCalled()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-reconnect"]')).click()
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain('Connected'))
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  expect(root.querySelector('[data-action="cloud-sign-out"]')).not.toBeNull()
  expect(root.querySelector('[data-action="cloud-google-sign-in"]')).toBeNull()
  expect(client.snapshot()?.userId).toBe('1001')
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(google.requestCredential).toHaveBeenCalledOnce()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-sign-out"]')).click()
  await vi.waitFor(() => expect(client.canRestore()).toBe(false))
  expect(root.querySelector('[data-action="cloud-reconnect"]')).toBeNull()
})

it('leaves offline players alone', () => {
  const { root, google, transport } = mount(null)
  expect(root.querySelector('[data-action="cloud-google-sign-in"]')).toBeNull()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  expect(root.querySelector('[data-action="cloud-google-sign-in"]')).not.toBeNull()
  expect(root.querySelector('[data-action="cloud-sign-out"]')).toBeNull()
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
})


function connectedPanel(lastError: string | null = null, enabled = true, overrides: Partial<CloudSyncInfo> = {},
  connection?: () => CloudConnectionDiagnostics, requiresReconnect = () => false) {
  const account: CloudAccount = { userId: 'private-google-subject', trackBackupsAllowed: true,
    personalRecordsAllowed: true, progress: { ledger: newQuestLedger(0), revision: 7,
      ownedOutfits: [], equippedOutfits: {}, legacyImported: true } }
  const client = { snapshot: () => account, refresh: vi.fn(async () => account), connectionDiagnostics: connection,
    requiresReconnect, reconnect: vi.fn(async () => account) } as unknown as CloudProgressPort
  const info: CloudSyncInfo = { enabled, busy: false, lastAttempt: 100, lastSuccess: lastError ? null : 100,
    lastError, lastResult: null, pendingActivities: 0, ...overrides }
  const sync = vi.fn(async () => 'Sync completed')
  let refreshPanel: (() => void) | undefined
  const root = createCloudProgressPanel(client, undefined, sync, { disableDeviceSync: undefined, syncInfo: () => info,
    subscribeSync: listener => { refreshPanel = listener; return () => { refreshPanel = undefined } } })
  document.body.append(root)
  const control = (action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  return { root, control, sync, refresh: () => refreshPanel?.() }
}

it('shows one compact row when synced, with only Disconnect and Diagnostics in the overflow', async () => {
  const { root, control } = connectedPanel()
  await vi.waitFor(() => expect(root.textContent).toContain('Connected · Synced'))
  expect(root.querySelectorAll('button')).toHaveLength(1)
  requireFixture(control('cloud-account-menu')).click()
  expect(control('cloud-sign-out')?.textContent).toBe('Disconnect')
  expect(control('cloud-diagnostics')).not.toBeNull()
  expect(control('cloud-device-sync')).toBeNull()
  expect(control('cloud-google-sign-in')).toBeNull()
})

it('offers Sync only after a failure and exports diagnostics without credentials or account identifiers', async () => {
  const gameVersion = 'b'.repeat(40)
  const physicsVersion = 'c'.repeat(64)
  const nativeRelease = { channel: 'play', versionCode: 1000000, versionName: '2.0.0' } as const
  vi.spyOn(nativeReleaseSource, 'androidRelease').mockReturnValue(nativeRelease)
  vi.spyOn(physicsVersionSource, 'readGamePhysicsVersion').mockReturnValue(physicsVersion)
  vi.stubEnv('TRACKFORGE_GAME_VERSION', gameVersion)
  vi.stubEnv('VITE_TRACKFORGE_BUILD_RUN', '123')
  vi.stubEnv('VITE_TRACKFORGE_BUILD_ATTEMPT', '2')
  const { root, control, sync } = connectedPanel('HTTP 503; Bearer private-token', true, {
    careerRaceDiagnostics: { recent: [], storageError: 'write-failed' },
  })
  await vi.waitFor(() => expect(root.textContent).toContain('Connected · Sync failed'))
  requireFixture(control('cloud-account-menu')).click()
  expect(control('cloud-device-sync')?.textContent).toBe('Sync')
  requireFixture(control('cloud-diagnostics')).click()
  expect(root.querySelector('details')?.open).toBe(false)
  const report = JSON.parse(requireFixture(requireFixture(root.querySelector('pre')).textContent))
  expect(report).toMatchObject({ nativeRelease, gameVersion, physicsVersion, buildRun: '123', buildAttempt: '2',
    inventoryRevision: 7, pendingActivities: 0, lastError: 'HTTP 503; Bearer [redacted]',
    careerRaceDiagnostics: { recent: [], storageError: 'write-failed' } })
  expect(JSON.stringify(report)).not.toContain('private-google-subject')
  expect(JSON.stringify(report)).not.toContain('private-token')
  expect(control('cloud-export-diagnostics')).not.toBeNull()
  expect(sync).not.toHaveBeenCalled()
})

it('reports a failed direct account request even after successful sync and offers retry until it clears', () => {
  let failure: CloudConnectionDiagnostics['lastAccountFailure'] = { route: 'inventory', status: 503 }
  const { root, control, refresh } = connectedPanel(null, true, {}, () => ({
    credentialExpiresAt: null, lastCredentialMs: null, lastInventoryReadMs: null, lastInventoryReadAt: null,
    ...(failure ? { lastAccountFailure: failure } : {}),
  }))
  expect(root.querySelector('[role="status"]')?.textContent).toBe('Connected · Sync failed')
  expect(root.querySelector('[role="status"]')?.getAttribute('data-status')).toBe('error')
  control('cloud-account-menu')?.click()
  expect(control('cloud-device-sync')?.textContent).toBe('Sync')
  failure = undefined
  refresh()
  expect(root.querySelector('[role="status"]')?.textContent).toBe('Connected · Synced')
  expect(control('cloud-device-sync')).toBeNull()
})

it('does not report a connected account as synced when its credentials require reconnect', () => {
  const { root, control } = connectedPanel(null, true, {}, undefined, () => true)
  expect(root.querySelector('[role="status"]')?.textContent).toBe('Connected · Reconnect required')
  control('cloud-account-menu')?.click()
  expect(control('cloud-reconnect')?.textContent).toBe('Reconnect')
  expect(control('cloud-device-sync')).toBeNull()
})

it('preserves explicit first-time device upload consent', async () => {
  const { root, control, sync } = connectedPanel(null, false)
  await vi.waitFor(() => expect(root.textContent).toContain('Sync not enabled'))
  requireFixture(control('cloud-account-menu')).click()
  expect(control('cloud-device-sync')?.textContent).toBe('Enable sync')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  try {
    requireFixture(control('cloud-device-sync')).click()
    expect(confirm).toHaveBeenCalledOnce()
    expect(sync).not.toHaveBeenCalled()
  } finally { confirm.mockRestore() }
})

it('offers a direct setup action that opens diagnostics with inventory initialization options', async () => {
  const account: CloudAccount = { userId: '1001', trackBackupsAllowed: true,
    legacyImportAllowed: true, progress: null }
  const client = { snapshot: () => account, refresh: vi.fn(async () => account) } as unknown as CloudProgressPort
  const root = createCloudProgressPanel(client, newQuestLedger(0))
  document.body.append(root)

  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Connected · Setup required'))
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  expect(root.textContent).toContain('Connected · Setup required')
  expect(root.querySelector('[data-action="cloud-complete-setup"]')?.textContent).toBe('Complete setup')

  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-complete-setup"]')).click()

  expect(root.querySelector('[data-action="cloud-diagnostics"]')).toBeNull()
  expect(root.querySelector('[data-action="cloud-import"]')).toBeNull()
  expect(root.querySelector('[data-action="cloud-create-empty"]')?.textContent).toBe('Create cloud inventory')
})


it('does not fetch fresh account data on repeated Profile mounts', async () => {
  const { client, transport } = mount('1001')
  await client.restore()
  const next = createCloudProgressPanel(client, undefined)
  expect(next.querySelector('[role="status"]')?.textContent).toContain('Connected')
  expect(transport).toHaveBeenCalledTimes(1)
})

it('updates a mounted Profile on background sync completion without remounting or refreshing', () => {
  const account: CloudAccount = { userId: '1001', progress: null }
  const client = { snapshot: () => account, needsRefresh: () => false, refresh: vi.fn() } as unknown as CloudProgressPort
  let info: CloudSyncInfo = { enabled: true, busy: true, lastAttempt: 100, lastSuccess: null,
    lastError: null, lastResult: null, pendingActivities: 0 }
  let notify: (() => void) | undefined
  let dispose: (() => void) | undefined
  const unsubscribe = vi.fn()
  const root = createCloudProgressPanel(client, undefined, undefined, { disableDeviceSync: undefined, syncInfo: () => info,
    subscribeSync: listener => { notify = listener; return unsubscribe }, registerCleanup: cleanup => { dispose = cleanup } })
  expect(root.textContent).toContain('Syncing data')
  info = { ...info, busy: false, lastSuccess: 200 }
  notify?.()
  expect(root.textContent).not.toContain('Syncing')
  expect(root.textContent).toContain('Connected')
  expect(client.refresh).not.toHaveBeenCalled()
  dispose?.()
  expect(unsubscribe).toHaveBeenCalledOnce()
  info = { ...info, busy: true }
  notify?.()
  expect(root.textContent).not.toContain('Syncing')
})


it('distinguishes a server outage and retries without opening Google again', async () => {
  const { root, client, transport, google } = mount('1001')
  for (let i = 0; i < 3; i++) transport.mockResolvedValueOnce(new Response('', { status: 503 }))
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-reconnect"]')).click()
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Cloud server temporarily unavailable'))
  expect(client.canRestore()).toBe(true)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  expect(root.querySelector('[data-action="cloud-reconnect"]')?.textContent).toBe('Retry connection')
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-diagnostics"]')).click()
  expect(JSON.parse(requireFixture(requireFixture(root.querySelector('pre')).textContent)).connection.lastAccountFailure).toEqual({ route: 'session', status: 503 })
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-close-diagnostics"]')).click()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-reconnect"]')).click()
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain('Connected'))
  expect(google.requestCredential).toHaveBeenCalledOnce()
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
})


it('enables private sync for the verified owner in the same explicit Connect action', async () => {
  const account: CloudAccount = { userId: 'new-player', trackBackupsAllowed: true, personalRecordsAllowed: true, progress: null }
  let connected: CloudAccount | undefined
  const signIn = vi.fn(async () => { connected = account; return account })
  const client = { snapshot: () => connected, signIn, canRestore: () => false } as unknown as CloudProgressPort
  const enable = vi.fn()
  const disable = vi.fn()
  const careerAccountReady = vi.fn()
  const root = createCloudProgressPanel(client, undefined, undefined, { disableDeviceSync: disable, syncInfo: undefined, subscribeSync: undefined, registerCleanup: undefined, enableDeviceSync: enable, careerAccountReady })
  document.body.append(root)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  expect(root.textContent).toContain('Connecting enables private sync')
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-google-sign-in"]')).click()
  await vi.waitFor(() => expect(enable).toHaveBeenCalledExactlyOnceWith('new-player'))
  await vi.waitFor(() => expect(careerAccountReady).toHaveBeenCalledOnce())
  expect(signIn).toHaveBeenCalledOnce()
  expect(disable).toHaveBeenCalledBefore(signIn)
})

it('does not re-enable opted-out device sync on same-account reconnect', async () => {
  const account: CloudAccount = { userId: 'returning-player', trackBackupsAllowed: true, progress: null }
  let connected: CloudAccount | undefined
  const client = { snapshot: () => connected, requiresReconnect: () => !connected, reconnect: vi.fn(async () => { connected = account; return account }) } as unknown as CloudProgressPort
  const enable = vi.fn()
  const sync = vi.fn(async () => 'synced')
  const root = createCloudProgressPanel(client, undefined, sync, { disableDeviceSync: undefined,
    syncInfo: () => ({ enabled: false, busy: false, lastAttempt: null, lastSuccess: null, lastError: null, lastResult: null, pendingActivities: 0 }),
    subscribeSync: undefined, registerCleanup: undefined, enableDeviceSync: enable })
  document.body.append(root)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-reconnect"]')).click()
  await vi.waitFor(() => expect(root.textContent).toContain('Connected'))
  expect(enable).not.toHaveBeenCalled()
  expect(sync).not.toHaveBeenCalled()
})

it('enables sync for the verified browser account on email reconnect in Profile', async () => {
  const account: CloudAccount = { userId: '1001', progress: null, trackBackupsAllowed: true, authOnly: true }
  let expired = true
  const client = {
    emailOnly: true, snapshot: () => expired ? undefined : account, requiresReconnect: () => expired, reconnect: vi.fn(),
    requestEmailCode: vi.fn(async () => ({ challengeId: 'reconnect-challenge' })),
    verifyEmailCode: vi.fn(async () => { expired = false; return account }),
  } as unknown as CloudProgressPort
  const enable = vi.fn()
  const root = createCloudProgressPanel(client, undefined, undefined, { enableDeviceSync: enable })
  document.body.append(root)
  const control = (action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  requireFixture(control('cloud-account-menu')).click()
  expect(root.textContent).toMatch(/reload.*new email code/i)
  expect(control('cloud-reconnect')).toBeNull()
  expect(control('cloud-google-sign-in')).toBeNull()
  expect(control('cloud-sign-out')).toBeNull()
  requireFixture(control('cloud-email-sign-in')).click()
  const modal = requireFixture(document.querySelector('.email-code-modal'))
  requireFixture(modal.querySelector<HTMLInputElement>('input[name="email"]')).value = 'racer@example.test'
  requireFixture(modal.querySelector('form')).requestSubmit()
  await vi.waitFor(() => expect(modal.querySelector('input[name="code"]')).not.toBeNull())
  requireFixture(modal.querySelector<HTMLInputElement>('input[name="code"]')).value = '012345'
  requireFixture(modal.querySelector('form')).requestSubmit()
  await vi.waitFor(() => expect(document.querySelector('.email-code-modal')).toBeNull())
  await vi.waitFor(() => expect(control('cloud-account-menu')?.disabled).toBe(false))
  requireFixture(control('cloud-account-menu')).click()
  expect(control('cloud-sign-out')).not.toBeNull()
  expect(client.verifyEmailCode).toHaveBeenCalledExactlyOnceWith('reconnect-challenge', '012345', false)
  expect(enable).toHaveBeenCalledExactlyOnceWith('1001')
})

it('keeps manual recovery unavailable when device sync is disabled', async () => {
  const account: CloudAccount = { userId: '1001', trackBackupsAllowed: true, progress: {
    ledger: newQuestLedger(0), revision: 1, ownedOutfits: [], equippedOutfits: {}, legacyImported: true,
  } }
  const client = { emailOnly: true, snapshot: () => account } as unknown as CloudProgressPort
  const sync = vi.fn(async () => 'Synced')
  const root = createCloudProgressPanel(client, undefined, sync, {
    syncInfo: () => ({ enabled: false, busy: false, lastAttempt: null, lastSuccess: null, lastError: null, lastResult: null, pendingActivities: 0 }),
  })
  const control = (action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  requireFixture(control('cloud-account-menu')).click()
  requireFixture(control('cloud-diagnostics')).click()
  expect(control('cloud-device-recover')).toBeNull()
  requireFixture(control('cloud-close-diagnostics')).click()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    requireFixture(control('cloud-account-menu')).click()
    requireFixture(control('cloud-device-sync')).click()
    await vi.waitFor(() => expect(control('cloud-account-menu')?.disabled).toBe(false))
    expect(sync).not.toHaveBeenCalled()
    requireFixture(control('cloud-account-menu')).click()
    requireFixture(control('cloud-device-sync')).click()
    await vi.waitFor(() => expect(sync).toHaveBeenCalledOnce())
  } finally { confirm.mockRestore() }
})


it('distinguishes a completed sync with a scheduled follow-up from unsynchronized activities', () => {
  const { root, control } = connectedPanel(null, true, { startupFollowupPending: true })
  expect(root.querySelector('[role="status"]')?.textContent).toBe('Connected · Sync scheduled')
  expect(root.textContent).toContain('Automatic sync resumes at home when online.')
  requireFixture(control('cloud-account-menu')).click()
  expect(control('cloud-device-sync')).toBeNull()
  const pending = connectedPanel(null, true, { startupFollowupPending: true, pendingActivities: 2 })
  expect(pending.root.querySelector('[role="status"]')?.textContent).toBe('Connected · Pending sync')
  const failed = connectedPanel('HTTP 503', true, { startupFollowupPending: true, lastSuccess: 100 })
  expect(failed.root.querySelector('[role="status"]')?.textContent).toBe('Connected · Sync failed')
})

it('does not initiate a competing account refresh when a controller owns synchronization', () => {
  const account: CloudAccount = { userId: '1001', progress: null }
  const refresh = vi.fn(async () => account)
  const client = { snapshot: () => account, needsRefresh: () => true, refresh } as unknown as CloudProgressPort
  createCloudProgressPanel(client, undefined, undefined, { disableDeviceSync: undefined, syncInfo: () => ({
    enabled: true, busy: false, lastAttempt: 100, lastSuccess: 100,
    lastError: null, lastResult: null, pendingActivities: 0,
  }) })
  expect(refresh).not.toHaveBeenCalled()
})


it('shows a retryable scheduled connection rather than asking for Google reconnect after cancelled startup', async () => {
  const { client, google, transport } = mount('1001')
  google.requestAutomaticCredential.mockResolvedValue('tf1a.durable-token')
  const abort = new AbortController()
  transport.mockImplementationOnce(async () => {
    abort.abort(new Error('Startup deadline'))
    return Response.json({ userId: '1001', progress: null, authOnly: true })
  })
  await expect(client.restore(abort.signal)).rejects.toThrow('Startup deadline')
  const root = createCloudProgressPanel(client, undefined)
  expect(root.querySelector('[role="status"]')?.textContent).toBe('Connection scheduled')
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  const retry = root.querySelector<HTMLButtonElement>('[data-action="cloud-reconnect"]')
  expect(retry?.textContent).toBe('Retry connection')
  retry?.click()
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toContain('Connected'))
  expect(google.requestCredential).not.toHaveBeenCalled()
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
})

it('requires confirmation before requesting deletion, reports acceptance, and disconnects device sync', async () => {
  let current: CloudAccount | undefined = { userId: '1001', progress: null, accountDeletionAllowed: true }
  const requestAccountDeletion = vi.fn(async () => undefined)
  const signOut = vi.fn(async () => { current = undefined })
  const disable = vi.fn()
  const client = { snapshot: () => current, requestAccountDeletion, signOut } as unknown as CloudProgressPort
  const root = createCloudProgressPanel(client, undefined, undefined, { disableDeviceSync: disable, syncInfo: () => ({
    enabled: false, busy: false, lastAttempt: null, lastSuccess: null, lastError: null, lastResult: null, pendingActivities: 0,
  }) })
  const click = (id: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)).click()
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  try {
    click('cloud-account-menu')
    click('cloud-delete-account')
    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')?.disabled).toBe(false))
    expect(requestAccountDeletion).not.toHaveBeenCalled()
    click('cloud-account-menu')
    click('cloud-delete-account')
    await vi.waitFor(() => expect(root.textContent).toContain('Account deletion requested.'))
    expect(requestAccountDeletion).toHaveBeenCalledOnce()
    expect(disable).toHaveBeenCalledOnce()
    expect(signOut).toHaveBeenCalledOnce()
  } finally { confirm.mockRestore() }
})

it('does not show an unsupported account deletion action', () => {
  const { root, control } = connectedPanel()
  requireFixture(control('cloud-account-menu')).click()
  expect(root.querySelector('[data-action="cloud-delete-account"]')).toBeNull()
})

it('does not mark a scheduled automatic restore as a failed reconnect', () => {
  const client = {
    snapshot: () => undefined,
    requiresReconnect: () => true,
    reconnect: vi.fn(),
    connectionDiagnostics: () => ({
      credentialExpiresAt: null, lastCredentialMs: null,
      lastInventoryReadMs: null, lastInventoryReadAt: null, restorePending: true,
    }),
  } as unknown as CloudProgressPort
  const root = createCloudProgressPanel(client, undefined)
  const status = root.querySelector('[role="status"]')
  expect(status?.textContent).toBe('Connection scheduled')
  expect(status?.getAttribute('data-status')).not.toBe('error')
  expect(client.reconnect).not.toHaveBeenCalled()
})

it('offers a confirmed guest reset in diagnostics when recovery data exists', async () => {
  const forgetGuest = vi.fn(async () => undefined)
  const client = { snapshot: () => undefined, hasGuestRecovery: async () => true, forgetGuest } as unknown as CloudProgressPort
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const root = createCloudProgressPanel(client, undefined)
  document.body.append(root)
  await vi.waitFor(() => expect(client.hasGuestRecovery).toBeDefined())
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-account-menu"]')).click()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-diagnostics"]')).click()
  await vi.waitFor(() => expect(root.querySelector('[data-action="cloud-forget-guest"]')).not.toBeNull())
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-forget-guest"]')).click()
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="cloud-forget-guest"]')?.disabled).toBe(false))
  expect(forgetGuest).not.toHaveBeenCalled()
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="cloud-forget-guest"]')).click()
  await vi.waitFor(() => expect(forgetGuest).toHaveBeenCalledOnce())
  confirm.mockRestore()
})
