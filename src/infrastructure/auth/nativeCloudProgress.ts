import { Capacitor, registerPlugin } from '@capacitor/core'
import type { KeyValueStore } from '@/application/ports/storage'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { CloudProgressClient, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { DeviceSessionClient, SessionRejected } from '@/application/progression/deviceSession'
import { prepareGuestRecovery } from '@/application/progression/guestRecoveryCredential'
import { createNativeGuestRecoveryStorage } from './nativeGuestRecovery'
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

async function googleToken(plugin: NativeGoogleIdentity): Promise<string> {
  const result = await plugin.requestCredential({ mode: 'interactive' })
  if (!result.idToken) throw new Error('Google did not return a credential.')
  return result.idToken
}

function createNativeIdentity(storage: KeyValueStore, plugin: NativeGoogleIdentity, sessions: DeviceSessionClient) {
  const guestStorage = createNativeGuestRecoveryStorage()
  let epoch = 0
  const remembered = () => storage.get(STORAGE_KEYS.rememberedCloudAccount)
  async function recoverGuest(owner: string, current: () => void): Promise<string> {
    if (!guestStorage) throw new SessionRejected()
    const guest = await prepareGuestRecovery(guestStorage, 'guest')
    current()
    if (guest.expectedUserId !== owner) throw new Error('Cloud account changed.')
    const access = await sessions.acquireGuest(guest.secret, owner)
    current()
    return access
  }
  async function credential(mode: 'interactive' | 'automatic'): Promise<string> {
    const generation = ++epoch
    const owner = remembered()
    const current = () => {
      if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
    }
    if (owner) {
      try {
        const restored = await sessions.restore(owner)
        current()
        if (restored) return restored
        if (owner.startsWith('guest_') && guestStorage) {
          return recoverGuest(owner, current)
        }
      } catch (error) {
        current()
        if (error instanceof SessionRejected && owner.startsWith('guest_') && guestStorage) {
          return recoverGuest(owner, current)
        }
        if (!(error instanceof SessionRejected) || mode === 'automatic') throw error
        await sessions.signOut()
        current()
      }
    } else {
      // Explicit account switch clears the previous secure session before Google.
      await sessions.signOut()
      current()
    }
    const result = await sessions.observe(mode === 'automatic' ? 'google-automatic' : 'google-interactive', async () => {
      const value = await plugin.requestCredential({ mode })
      if (!value.idToken) throw new Error('Google did not return a credential.')
      return value.idToken
    })
    current()
    const access = await sessions.exchange(result, owner ?? undefined)
    current()
    return access
  }
  return {
    ...(guestStorage ? {
      async recoverLinkedGuestCredential(owner: string) {
        const generation = epoch
        const token = await googleToken(plugin)
        if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
        const access = await sessions.exchange(token, owner)
        if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
        return access
      },
      async switchGuestCredential() {
        const generation = epoch
        const owner = remembered()
        const token = await googleToken(plugin)
        if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
        const access = await sessions.exchange(token)
        if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
        return access
      },
      async requestGuestCredential() {
        const generation = ++epoch
        const guest = await prepareGuestRecovery(guestStorage, null)
        if (generation !== epoch || (remembered() && remembered() !== guest.expectedUserId)) throw new Error('Sign-in changed.')
        if (!storage.set(STORAGE_KEYS.rememberedCloudAccount, guest.expectedUserId)) throw new Error('Could not remember this account on the device.')
        const access = await sessions.acquireGuest(guest.secret, guest.expectedUserId)
        if (generation !== epoch || remembered() !== guest.expectedUserId) throw new Error('Sign-in changed.')
        return access
      },
      async linkGuestCredential(owner: string, token: string) {
        const generation = epoch
        const idToken = await googleToken(plugin)
        if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
        const access = await sessions.linkGuest(idToken, owner, token)
        if (generation !== epoch || remembered() !== owner) throw new Error('Sign-in changed.')
        return access
      },
    } : {}),
    sessionDiagnostics: () => sessions.diagnostics(),
    requestCredential: () => credential('interactive'),
    requestAutomaticCredential: () => credential('automatic'),
    async clearCredentialState() {
      ++epoch
      try { await sessions.signOut() }
      finally { await plugin.clearCredentialState() }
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
  }, versionedFetch, undefined, android)
  const remembered = () => storage.get(STORAGE_KEYS.rememberedCloudAccount)
  return new CloudProgressClient(api, createNativeIdentity(storage, plugin, sessions), sessions.fetch, { mode: 'discover', remembered: {
    read: remembered,
    write: userId => storage.set(STORAGE_KEYS.rememberedCloudAccount, userId),
    clear: () => storage.remove(STORAGE_KEYS.rememberedCloudAccount),
  } })
}
