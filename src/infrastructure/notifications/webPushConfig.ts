const MAX_CONFIG_VALUE = 256
const VAPID_KEY = /^[A-Za-z0-9_-]{64,256}$/
export const FIREBASE_WEB_SDK = 'https://www.gstatic.com/firebasejs/13.5.1/'
export const WEB_PUSH_WORKER = '/wheeligans-push-sw.js'

export interface FirebaseWebConfig {
  apiKey: string
  projectId: string
  appId: string
  messagingSenderId: string
}

export interface WebPushConfig {
  firebase: FirebaseWebConfig
  vapidKey: string
}

function validString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_CONFIG_VALUE && value === value.trim()
}

/** Only public web app identifiers and the public web-push key may enter client assets. */
export function decodeWebPushConfig(raw: unknown, key: unknown): WebPushConfig | undefined {
  if (typeof raw !== 'string' || typeof key !== 'string' || !VAPID_KEY.test(key)) return undefined
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return undefined }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
  const { apiKey, projectId, appId, messagingSenderId } = parsed as Record<string, unknown>
  if (!validString(apiKey) || !validString(projectId) || !validString(appId) || !validString(messagingSenderId)) return undefined
  if (!appId.startsWith(`1:${messagingSenderId}:web:`) || !/^[0-9]+$/.test(messagingSenderId)) return undefined
  return { firebase: { apiKey, projectId, appId, messagingSenderId }, vapidKey: key }
}

export function workerAddress(config: WebPushConfig, origin: string): URL {
  const url = new URL(WEB_PUSH_WORKER, origin)
  url.searchParams.set('config', JSON.stringify(config.firebase))
  return url
}
