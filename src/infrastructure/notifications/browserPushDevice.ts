import type { PushNotificationDevice } from '@/application/progression/pushNotificationPreferences'
import { decodeWebPushConfig, FIREBASE_WEB_SDK, type FirebaseWebConfig, type WebPushConfig } from './webPushConfig'
import { ensurePushWorker, existingPushWorker, pushWorkerCommand } from './webPushWorkerClient'

interface FirebaseAppSdk {
  initializeApp(config: FirebaseWebConfig, name: string): unknown
  getApps(): { name: string }[]
}
interface FirebaseMessagingSdk {
  isSupported(): Promise<boolean>
  getMessaging(app: unknown): unknown
  getToken(messaging: unknown, options: { vapidKey: string; serviceWorkerRegistration: ServiceWorkerRegistration }): Promise<string>
  onMessage(messaging: unknown, listener: (payload: { data?: unknown }) => void): () => void
}
interface MessagingRuntime {
  sdk: FirebaseMessagingSdk
  messaging: unknown
}

const FIREBASE_APP_NAME = 'wheeligans-push'

async function loadMessaging(config: WebPushConfig): Promise<MessagingRuntime> {
  const appUrl = `${FIREBASE_WEB_SDK}firebase-app.js`
  const messagingUrl = `${FIREBASE_WEB_SDK}firebase-messaging.js`
  const [app, sdk] = await Promise.all([
    import(/* @vite-ignore */ appUrl) as Promise<FirebaseAppSdk>,
    import(/* @vite-ignore */ messagingUrl) as Promise<FirebaseMessagingSdk>,
  ])
  if (!await sdk.isSupported()) throw new Error('Push messaging is unavailable in this browser.')
  const instance = app.getApps().find(entry => entry.name === FIREBASE_APP_NAME) ??
    app.initializeApp(config.firebase, FIREBASE_APP_NAME)
  return { sdk, messaging: sdk.getMessaging(instance) }
}

function supportedBrowser(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator &&
    typeof Notification !== 'undefined' && typeof PushManager !== 'undefined' && typeof caches !== 'undefined'
}

/** Constructed only by the authenticated, top-level production browser adapter.
 * Loading the SDK and registering a service worker are deferred until explicit
 * opt-in or refresh of an already registered installation. */
export function createBrowserPushDevice(config = decodeWebPushConfig(
  import.meta.env.VITE_TRACKFORGE_FIREBASE_WEB_CONFIG_JSON, import.meta.env.VITE_TRACKFORGE_FIREBASE_VAPID_KEY,
)): PushNotificationDevice | undefined {
  if (!config || !supportedBrowser()) return undefined
  let runtime: Promise<MessagingRuntime> | undefined
  let foreground: (() => void) | undefined
  const messaging = () => {
    runtime ??= loadMessaging(config)
    return runtime.catch(error => { runtime = undefined; throw error })
  }
  return {
    platform: 'web',
    async state() {
      const worker = await existingPushWorker()
      const consent = worker ? await pushWorkerCommand(worker, { action: 'state' }) : {}
      return { available: true, permitted: Notification.permission === 'granted', ...consent }
    },
    async requestNotificationPermission() {
      return { permitted: await Notification.requestPermission() === 'granted' }
    },
    async getToken() {
      if (Notification.permission !== 'granted') throw new Error('Browser notification permission is not granted.')
      const worker = await ensurePushWorker(config)
      const instance = await messaging()
      foreground?.()
      foreground = instance.sdk.onMessage(instance.messaging, payload => {
        void pushWorkerCommand(worker, { action: 'display', data: payload.data }).catch(() => console.warn('Could not display browser notification.'))
      })
      const token = await instance.sdk.getToken(instance.messaging, { vapidKey: config.vapidKey, serviceWorkerRegistration: worker })
      return { token }
    },
    async activate(registration) {
      const worker = await ensurePushWorker(config)
      await pushWorkerCommand(worker, { action: 'activate', registration })
    },
    async deactivate() {
      foreground?.()
      foreground = undefined
      const worker = await existingPushWorker()
      return worker ? pushWorkerCommand(worker, { action: 'deactivate' }) : {}
    },
  }
}
