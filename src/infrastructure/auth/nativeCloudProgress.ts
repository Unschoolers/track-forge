import { Capacitor, registerPlugin } from '@capacitor/core'
import type { KeyValueStore } from '@/application/ports/storage'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { CloudProgressClient, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { DeviceSessionClient, SessionRejected } from '@/application/progression/deviceSession'

interface NativeGoogleIdentity {
  requestCredential(options: { mode: 'interactive' | 'automatic' }): Promise<{ idToken?: string }>
  clearCredentialState(): Promise<void>
  readSession(): Promise<{ data?: string }>
  writeSession(options: { data: string }): Promise<void>
  clearSession(): Promise<void>
}
const plugin = registerPlugin<NativeGoogleIdentity>('TrackForgeGoogleIdentity')

/** Android production and preview share the optional cloud account client. Server flags control capabilities. */
export function createNativeCloudProgress(storage: KeyValueStore): CloudProgressPort | undefined {
  if (Capacitor.getPlatform() !== 'android') return undefined
  const api = 'https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net/api'
  const sessions = new DeviceSessionClient(api, {
    read: async () => (await plugin.readSession()).data,
    write: data => plugin.writeSession({ data }),
    clear: () => plugin.clearSession(),
  })
  let epoch = 0
  const remembered = () => storage.get(STORAGE_KEYS.rememberedCloudAccount)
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
      } catch (error) {
        current()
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
  return new CloudProgressClient(api, {
    sessionDiagnostics: () => sessions.diagnostics(),
    requestCredential: () => credential('interactive'),
    requestAutomaticCredential: () => credential('automatic'),
    async clearCredentialState() {
      ++epoch
      try { await sessions.signOut() }
      finally { await plugin.clearCredentialState() }
    },
  }, sessions.fetch, 'discover', {
    read: remembered,
    write: userId => storage.set(STORAGE_KEYS.rememberedCloudAccount, userId),
    clear: () => storage.remove(STORAGE_KEYS.rememberedCloudAccount),
  })
}
