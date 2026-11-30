import { Capacitor, registerPlugin } from '@capacitor/core'
import type { KeyValueStore } from '@/application/ports/storage'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { CloudProgressClient, type CloudProgressPort } from '@/application/progression/cloudProgress'

interface NativeGoogleIdentity {
  requestCredential(options: { mode: 'interactive' | 'automatic' }): Promise<{ idToken?: string }>
  clearCredentialState(): Promise<void>
}
const plugin = registerPlugin<NativeGoogleIdentity>('TrackForgeGoogleIdentity')

/** Preview only: absent configuration leaves the current offline game untouched. */
export function createNativeCloudProgress(storage: KeyValueStore): CloudProgressPort | undefined {
  if (import.meta.env.VITE_TRACKFORGE_CLOUD_PREVIEW !== '1' || Capacitor.getPlatform() !== 'android') return undefined
  const api = 'https://trackforge-api-prod-b4hnfbdydqc7buf4.canadacentral-01.azurewebsites.net/api'
  return new CloudProgressClient(api, {
    async requestCredential() {
      const result = await plugin.requestCredential({ mode: 'interactive' })
      if (!result.idToken) throw new Error('Google did not return a credential.')
      return result.idToken
    },
    async requestAutomaticCredential() {
      const result = await plugin.requestCredential({ mode: 'automatic' })
      if (!result.idToken) throw new Error('Google did not return a credential.')
      return result.idToken
    },
    clearCredentialState: () => plugin.clearCredentialState(),
  }, fetch, import.meta.env.VITE_TRACKFORGE_CLOUD_INVENTORY_PREVIEW === '1' ? 'discover' : true, {
    read: () => storage.get(STORAGE_KEYS.rememberedCloudAccount),
    write: userId => storage.set(STORAGE_KEYS.rememberedCloudAccount, userId),
    clear: () => storage.remove(STORAGE_KEYS.rememberedCloudAccount),
  })
}
