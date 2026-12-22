import type { CloudHttpTransport } from './cloudHttp'
import { PushNotificationPreferences, PushRegistrationCleanupError, type PushNotificationDevice } from './pushNotificationPreferences'

interface NotificationAccountAccess {
  readonly current: () => { owner: string; epoch: number } | undefined
  readonly accessToken: () => string | undefined
  readonly signal: () => AbortSignal
  readonly transport: CloudHttpTransport
}

async function sendRegistration(access: NotificationAccountAccess, platform: PushNotificationDevice['platform'],
  { token, enabled, credential, signal }: { token: string; enabled: boolean; credential: string | undefined; signal?: AbortSignal }): Promise<void> {
  if (!credential) throw new Error('Reconnect your account before managing notifications.')
  await access.transport.send('push-devices', {
    method: enabled ? 'POST' : 'DELETE', headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, platform }),
  }, async response => {
    const result: unknown = await response.json()
    if (typeof result !== 'object' || result === null || !('registered' in result) || result.registered !== enabled) {
      throw new Error('Invalid push registration response.')
    }
  }, [signal])
}

export function createCloudPushPreferences(device: PushNotificationDevice, access: NotificationAccountAccess) {
  const preferences = new PushNotificationPreferences(device, access.current,
    (token, enabled) => sendRegistration(access, device.platform, { token, enabled, credential: access.accessToken(), signal: access.signal() }))
  return Object.assign(preferences, {
    disconnectCurrent(): Promise<void> {
      const credential = access.accessToken()
      const owner = access.current()?.owner
      // Preserve the old credential for cleanup, without touching the new account or its abort signal.
      return preferences.disconnect(owner, (token, enabled) =>
        sendRegistration(access, device.platform, { token, enabled, credential })).catch((error: unknown) => {
          // A server cleanup failure does not keep players signed in after local consent was revoked.
          if (!(error instanceof PushRegistrationCleanupError)) throw error
          console.warn('Notification registration cleanup failed; local consent has been revoked.')
        })
    },
    refreshQuietly(): void {
      void preferences.refresh().catch(() => { console.warn('Could not refresh push device registration.') })
    },
  })
}

export type CloudPushPreferences = ReturnType<typeof createCloudPushPreferences>
