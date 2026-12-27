import { paymentPlatform } from '../billing/paymentPlatform'
import type { KeyValueStore } from '@/application/ports/storage'
import { CloudProgressClient, type CloudProgressPort, type PlayerAuthenticationPort } from '@/application/progression/cloudProgress'
import { DeviceSessionClient, type DeviceSessionStorage } from '@/application/progression/deviceSession'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { BROWSER_GAME_ORIGIN } from '@/infrastructure/browserGame'
import { createBrowserPushDevice } from '@/infrastructure/notifications/browserPushDevice'
import { createCloudSessionFetch, readInstalledClientBuild } from './cloudSessionFetch'

function volatileSessionStorage(): DeviceSessionStorage {
  let session: string | undefined
  return {
    async read() { return session },
    async write(data) { session = data },
    async clear() { session = undefined },
  }
}

function createEmailIdentity(sessions: DeviceSessionClient): PlayerAuthenticationPort {
  let generation = 0
  return {
    emailOnly: true,
    requestEmailCode: email => sessions.requestEmailCode(email),
    async verifyEmailCodeCredential(challenge, code, owner, token, existingOnly) {
      const started = generation
      const access = await sessions.verifyEmailCode(challenge, code, owner, token, existingOnly)
      if (started !== generation) throw new Error('Sign-in changed.')
      return access
    },
    async requestCredential() { throw new Error('Continue with email to sign in.') },
    sessionDiagnostics: () => sessions.diagnostics(),
    clearCredentialState() {
      generation += 1
      return sessions.signOut()
    },
  }
}

export function createBrowserCloudProgress(storage: KeyValueStore): CloudProgressPort | undefined {
  if (typeof window === 'undefined' || window.top !== window || !window.isSecureContext ||
      window.location.protocol !== 'https:' || window.location.origin !== BROWSER_GAME_ORIGIN) return undefined
  const build = readInstalledClientBuild()
  if (!build) return undefined
  // Keep access and rotating refresh tokens in this page's memory. A reload starts signed out.
  const sessions = new DeviceSessionClient(TRACKFORGE_API_BASE, volatileSessionStorage(),
    createCloudSessionFetch(storage, build), undefined, false)
  const pushDevice = createBrowserPushDevice()
  return new CloudProgressClient(TRACKFORGE_API_BASE, createEmailIdentity(sessions), sessions.fetch,
    { mode: 'discover', payments: paymentPlatform(), shopStorage: storage, ...(pushDevice ? { pushDevice } : {}) })
}
