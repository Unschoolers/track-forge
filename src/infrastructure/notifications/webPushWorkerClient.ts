import type { PushRegistration } from '@/application/progression/pushNotificationPreferences'
import { BROWSER_GAME_ORIGIN } from '@/infrastructure/browserGame'
import { WEB_PUSH_WORKER, workerAddress, type WebPushConfig } from './webPushConfig'

const WORKER_TIMEOUT_MS = 15_000
const TAP_WAKE = 'wheeligans-push-tap'

export type WorkerCommand =
  | { action: 'state' | 'deactivate' }
  | { action: 'activate'; registration: { owner: string; token: string } }
  | { action: 'display'; data: unknown }

function ownedWorker(worker: ServiceWorker | null | undefined): worker is ServiceWorker {
  if (!worker) return false
  const script = new URL(worker.scriptURL)
  return script.origin === window.location.origin && script.pathname === WEB_PUSH_WORKER
}

export async function existingPushWorker(): Promise<ServiceWorkerRegistration | undefined> {
  const registration = await navigator.serviceWorker.getRegistration('/')
  return ownedWorker(registration?.active) ? registration : undefined
}

async function withinDeadline<T>(promise: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<T>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('Browser notification worker did not respond. Try again.')), WORKER_TIMEOUT_MS)
    })])
  } finally { if (timeout !== undefined) clearTimeout(timeout) }
}

export async function ensurePushWorker(config: WebPushConfig): Promise<ServiceWorkerRegistration> {
  const address = workerAddress(config, window.location.origin)
  const existing = await navigator.serviceWorker.getRegistration('/')
  if (existing?.active?.scriptURL === address.href) return existing
  if (existing) {
    const workers = [existing.active, existing.installing, existing.waiting].filter(worker => worker != null)
    if (!workers.length || workers.some(worker => !ownedWorker(worker)))
      throw new Error('Another browser service worker is already serving the game.')
  }
  await navigator.serviceWorker.register(address.href, { scope: '/' })
  const registration = await withinDeadline(navigator.serviceWorker.ready)
  if (registration.active?.scriptURL !== address.href) throw new Error('Notification worker is updating. Reopen the game and try again.')
  return registration
}

function decodeReply(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Error('Invalid notification worker response.')
  const reply = value as Record<string, unknown>
  if (reply.ok !== true) throw new Error('Browser notification preferences could not be updated.')
  return reply
}

async function sendWorkerCommand(registration: ServiceWorkerRegistration, command: WorkerCommand | { action: 'consume-tap' }) {
  const worker = registration.active
  if (!ownedWorker(worker)) throw new Error('Browser notification worker unavailable.')
  const channel = new MessageChannel()
  try {
    const response = new Promise<unknown>((resolve, reject) => {
      channel.port1.onmessage = event => resolve(event.data)
      channel.port1.onmessageerror = () => reject(new Error('Invalid notification worker response.'))
      worker.postMessage(command, [channel.port2])
    })
    return decodeReply(await withinDeadline(response))
  } finally { channel.port1.close(); channel.port2.close() }
}

export async function pushWorkerCommand(registration: ServiceWorkerRegistration, command: WorkerCommand): Promise<PushRegistration> {
  const { owner, token } = await sendWorkerCommand(registration, command)
  if (owner === undefined && token === undefined) return {}
  if (typeof owner === 'string' && owner && typeof token === 'string' && token) return { owner, token }
  throw new Error('Invalid notification worker registration.')
}

function gameWorkerContainer(): ServiceWorkerContainer | undefined {
  if (typeof window === 'undefined' || typeof navigator === 'undefined' || window.top !== window ||
      !window.isSecureContext || window.location.origin !== BROWSER_GAME_ORIGIN) return undefined
  return navigator.serviceWorker
}

export async function consumeBrowserPushTap(): Promise<unknown> {
  if (!gameWorkerContainer()) return undefined
  const registration = await existingPushWorker()
  if (!registration) return undefined
  return (await sendWorkerCommand(registration, { action: 'consume-tap' })).tap
}

export function watchBrowserPushTap(wake: () => void): () => void {
  const container = gameWorkerContainer()
  if (!container) return () => {}
  let listening = true
  async function receive(event: MessageEvent<unknown>) {
    if (event.data !== TAP_WAKE) return
    const registration = await existingPushWorker().catch(() => {
      console.warn('Browser notification worker could not be checked.')
      return undefined
    })
    if (listening && registration?.active && event.source === registration.active) wake()
  }
  container.addEventListener('message', receive)
  return () => {
    listening = false
    container.removeEventListener('message', receive)
  }
}
