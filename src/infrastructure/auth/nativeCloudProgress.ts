import type { AccountChoice, AccountChoiceComparison } from '@/domain/progression/accountChoice'
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { KeyValueStore } from '@/application/ports/storage'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { CloudProgressClient, type CloudProgressPort, type PlayerAuthenticationPort } from '@/application/progression/cloudProgress'
import { DeviceSessionClient, SessionRejected } from '@/application/progression/deviceSession'
import { prepareGuestRecovery, readExistingGuestRecovery, type GuestRecoveryStorage } from '@/application/progression/guestRecoveryCredential'
import { createNativeGuestRecoveryStorage } from './nativeGuestRecovery'
import { withInstallationHint } from './installationId'
import { installedClientHeader } from '@/application/updates/clientBuild'

interface NativeGoogleIdentity {
  requestCredential(options: { mode: 'interactive' | 'automatic' }): Promise<{ idToken?: string }>
  clearCredentialState(): Promise<void>
  readSession(): Promise<{ data?: string }>
  writeSession(options: { data: string }): Promise<void>
  clearSession(): Promise<void>
}
const androidPlugin = registerPlugin<NativeGoogleIdentity>('TrackForgeGoogleIdentity')

interface DesktopIdentityBridge {
  core?: { invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> }
}

function desktopIdentity(): NativeGoogleIdentity | undefined {
  const core = (window as Window & { __TAURI__?: DesktopIdentityBridge }).__TAURI__?.core
  if (!core?.invoke) return undefined
  return {
    async requestCredential({ mode }) {
      if (mode === 'automatic') throw new SessionRejected()
      return { idToken: await core.invoke<string>('desktop_google_sign_in') }
    },
    // The Google browser session belongs to the browser; only the game session is cleared.
    async clearCredentialState() {},
    async readSession() {
      const data = await core.invoke<string | null>('desktop_session_read')
      return data === null ? {} : { data }
    },
    writeSession: ({ data }) => core.invoke<void>('desktop_session_write', { data }),
    clearSession: () => core.invoke<void>('desktop_session_clear'),
  }
}

export { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'

interface RegisteredSessionProvider {
  exchange(mode: 'interactive' | 'automatic', owner: string | undefined, current: () => void): Promise<string>
  link(owner: string, token: string, current: () => void): Promise<string>
  choose(owner: string, token: string, choice: AccountChoice, comparison: AccountChoiceComparison): Promise<string>
  clear(): Promise<void>
}

function createGoogleProvider(plugin: NativeGoogleIdentity, sessions: DeviceSessionClient): RegisteredSessionProvider {
  async function request(mode: 'interactive' | 'automatic'): Promise<string> {
    return sessions.observe(mode === 'automatic' ? 'google-automatic' : 'google-interactive', async () => {
      const result = await plugin.requestCredential({ mode })
      if (!result.idToken) throw new Error('Google did not return a credential.')
      return result.idToken
    })
  }
  return {
    async exchange(mode: 'interactive' | 'automatic', owner: string | undefined, current: () => void) {
      const credential = await request(mode)
      current()
      return sessions.exchange(credential, owner)
    },
    async link(owner: string, token: string, current: () => void) {
      const credential = await request('interactive')
      current()
      return sessions.linkGuest(credential, owner, token)
    },
    choose: (owner, token, choice, comparison) => sessions.chooseGuestAccount(owner, token, choice, comparison),
    clear: () => plugin.clearCredentialState(),
  }
}

function createCredentialRequester(provider: RegisteredSessionProvider, sessions: DeviceSessionClient,
  guestStorage: GuestRecoveryStorage | undefined, remembered: () => string | null, epoch: { value: number }) {
  async function recoverGuest(owner: string, current: () => void): Promise<string> {
    if (!guestStorage) throw new SessionRejected()
    const guest = await readExistingGuestRecovery(guestStorage, owner)
    current()
    if (!guest) throw new SessionRejected()
    const access = await sessions.acquireGuest(guest.secret, owner)
    current()
    return access
  }
  async function tryGuestRecovery(owner: string, mode: 'interactive' | 'automatic', current: () => void): Promise<string | undefined> {
    if (!owner.startsWith('guest_') || !guestStorage) return undefined
    try { return await recoverGuest(owner, current) }
    catch (error) {
      current()
      if (!(error instanceof SessionRejected) || mode === 'automatic') throw error
      return undefined
    }
  }
  return async function credential(mode: 'interactive' | 'automatic'): Promise<string> {
    const generation = ++epoch.value
    const owner = remembered()
    const current = () => {
      if (generation !== epoch.value || remembered() !== owner) throw new Error('Sign-in changed.')
    }
    if (owner) {
      try {
        const restored = await sessions.restore(owner)
        current()
        if (restored) return restored
      } catch (error) {
        current()
        if (!(error instanceof SessionRejected)) throw error
      }
      const guest = await tryGuestRecovery(owner, mode, current)
      if (guest) return guest
      // Opaque owners may be linked to email or Google. Never invoke Google
      // automatically for them after device-session recovery fails.
      if (mode === 'automatic' && owner.startsWith('guest_')) throw new SessionRejected()
    } else {
      // Explicit account switch clears the previous secure session before provider sign-in.
      await sessions.signOut()
      current()
    }
    const access = await provider.exchange(mode, owner ?? undefined, current)
    current()
    return access
  }
}

function createNativeIdentity(storage: KeyValueStore, provider: RegisteredSessionProvider, sessions: DeviceSessionClient): PlayerAuthenticationPort {
  const guestStorage = createNativeGuestRecoveryStorage()
  const epoch = { value: 0 }
  const remembered = () => storage.get(STORAGE_KEYS.rememberedCloudAccount)
  const credential = createCredentialRequester(provider, sessions, guestStorage, remembered, epoch)
  return {
    requestEmailCode: email => sessions.requestEmailCode(email),
    async verifyEmailCodeCredential(challenge, code, owner, token, existingOnly) {
      const generation = epoch.value
      const previous = remembered()
      if (owner !== undefined && previous !== owner) throw new Error('Sign-in changed.')
      const access = await sessions.verifyEmailCode(challenge, code, owner, token, existingOnly)
      if (generation !== epoch.value || remembered() !== previous) throw new Error('Sign-in changed.')
      return access
    },
    ...(guestStorage ? {
      async hasGuestRecovery() { return (await guestStorage.read()) !== undefined },
      async forgetGuestCredential() {
        const raw = await guestStorage.read()
        if (raw !== undefined && !await guestStorage.clearIfMatches(raw)) throw new Error('Guest credential changed. Retry.')
      },
      async recoverLinkedGuestCredential(owner: string) {
        const generation = epoch.value
        const current = () => { if (generation !== epoch.value || remembered() !== owner) throw new Error('Sign-in changed.') }
        const access = await provider.exchange('interactive', owner, current)
        if (generation !== epoch.value || remembered() !== owner) throw new Error('Sign-in changed.')
        return access
      },
      async requestGuestCredential() {
        const generation = ++epoch.value
        const guest = await prepareGuestRecovery(guestStorage, null)
        if (generation !== epoch.value || (remembered() && remembered() !== guest.expectedUserId)) throw new Error('Sign-in changed.')
        if (!storage.set(STORAGE_KEYS.rememberedCloudAccount, guest.expectedUserId)) throw new Error('Could not remember this account on the device.')
        const access = await sessions.acquireGuest(guest.secret, guest.expectedUserId)
        if (generation !== epoch.value || remembered() !== guest.expectedUserId) throw new Error('Sign-in changed.')
        return access
      },
      async linkGuestCredential(owner: string, token: string) {
        const generation = epoch.value
        const current = () => { if (generation !== epoch.value || remembered() !== owner) throw new Error('Sign-in changed.') }
        const access = await provider.link(owner, token, current)
        if (generation !== epoch.value || remembered() !== owner) throw new Error('Sign-in changed.')
        return access
      },
      async chooseGuestAccountCredential(owner: string, token: string, choice: AccountChoice, comparison: AccountChoiceComparison) {
        const generation = epoch.value
        if (remembered() !== owner) throw new Error('Sign-in changed.')
        const access = await provider.choose(owner, token, choice, comparison)
        if (generation !== epoch.value || remembered() !== owner) throw new Error('Sign-in changed.')
        return access
      },
    } : {}),
    sessionDiagnostics: () => sessions.diagnostics(),
    requestCredential: () => credential('interactive'),
    requestAutomaticCredential: () => credential('automatic'),
    async clearCredentialState() {
      ++epoch.value
      try { await sessions.signOut() }
      finally { await provider.clear() }
    },
  }
}

/** Both native platforms share session renewal and account ownership; browser builds remain offline-only. */
export function createNativeCloudProgress(storage: KeyValueStore): CloudProgressPort | undefined {
  const android = Capacitor.getPlatform() === 'android'
  const identity = android ? androidPlugin : desktopIdentity()
  if (!identity) return undefined
  const plugin: NativeGoogleIdentity = identity
  const api = TRACKFORGE_API_BASE
  const build = installedClientHeader(import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL,
    Number(import.meta.env.VITE_TRACKFORGE_BUILD_RUN), Number(import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT),
    Number(import.meta.env.VITE_TRACKFORGE_PLAY_VERSION_CODE))
  const versionedFetch: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers)
    if (build) headers.set('X-TrackForge-Client', build)
    return globalThis.fetch(input, { ...init, headers })
  }
  const sessions = new DeviceSessionClient(api, {
    read: async () => (await plugin.readSession()).data,
    write: data => plugin.writeSession({ data }),
    clear: () => plugin.clearSession(),
  }, withInstallationHint(versionedFetch, storage, api), undefined, android)
  const remembered = () => storage.get(STORAGE_KEYS.rememberedCloudAccount)
  return new CloudProgressClient(api, createNativeIdentity(storage, createGoogleProvider(plugin, sessions), sessions), sessions.fetch, { mode: 'discover', remembered: {
    read: remembered,
    write: userId => storage.set(STORAGE_KEYS.rememberedCloudAccount, userId),
    clear: () => storage.remove(STORAGE_KEYS.rememberedCloudAccount),
  } })
}
