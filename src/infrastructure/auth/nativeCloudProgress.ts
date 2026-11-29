import { Capacitor, registerPlugin } from '@capacitor/core'
import { CloudProgressClient, type CloudProgressPort } from '@/application/progression/cloudProgress'

interface NativeGoogleIdentity {
  requestCredential(options: { clientId: string; mode: 'interactive' }): Promise<{ idToken?: string }>
  clearCredentialState(): Promise<void>
}
const plugin = registerPlugin<NativeGoogleIdentity>('TrackForgeGoogleIdentity')

/** Preview only: absent configuration leaves the current offline game untouched. */
export function createNativeCloudProgress(): CloudProgressPort | undefined {
  if (import.meta.env.VITE_TRACKFORGE_CLOUD_PREVIEW !== '1' || Capacitor.getPlatform() !== 'android') return undefined
  const clientId = String(import.meta.env.VITE_TRACKFORGE_GOOGLE_CLIENT_ID ?? '').trim()
  const api = String(import.meta.env.VITE_TRACKFORGE_API_URL ?? '').trim()
  if (!clientId || !api) {
    console.error('Track Forge cloud preview is enabled but missing API or Google configuration.')
    return undefined
  }
  return new CloudProgressClient(api, {
    async requestCredential() {
      const result = await plugin.requestCredential({ clientId, mode: 'interactive' })
      if (!result.idToken) throw new Error('Google did not return a credential.')
      return result.idToken
    },
    clearCredentialState: () => plugin.clearCredentialState(),
  })
}
