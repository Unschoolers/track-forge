import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { FIREBASE_WEB_SDK, workerAddress, type WebPushConfig } from '@/infrastructure/notifications/webPushConfig'

const ORIGIN = 'https://wheeligans.whatfees.ca'
const config: WebPushConfig = {
  firebase: { apiKey: 'public-key', projectId: 'example-project', appId: '1:123456:web:example', messagingSenderId: '123456' },
  vapidKey: 'B'.repeat(87),
}
const payload = { title: 'New Cup', body: 'Ready to race?', eventId: `push-event:${'a'.repeat(64)}` }

function workerFixture() {
  const listeners = new Map<string, (event: Record<string, unknown>) => void>()
  const records = new Map<string, Response>()
  const alerts: { tag: string; close: ReturnType<typeof vi.fn> }[] = []
  const showNotification = vi.fn(async (_title: string, options: NotificationOptions) => {
    alerts.push({ tag: options.tag ?? '', close: vi.fn() })
  })
  const localFocus = vi.fn()
  const foreignFocus = vi.fn()
  const clients = {
    matchAll: vi.fn().mockResolvedValue([
      { url: 'https://other.example/', focus: foreignFocus },
      { url: `${ORIGIN}/`, focus: localFocus },
    ]),
    openWindow: vi.fn(),
  }
  const importScripts = vi.fn()
  const initializeApp = vi.fn()
  let background: ((message: { data: unknown }) => Promise<unknown>) | undefined
  runInNewContext(readFileSync('public/wheeligans-push-sw.js', 'utf8'), {
    URL, Response,
    location: { origin: ORIGIN, href: workerAddress(config, ORIGIN).href },
    caches: {
      open: async () => ({
        match: async (url: string) => records.get(url)?.clone(),
        put: async (url: string, response: Response) => { records.set(url, response) },
      }),
      delete: async () => { records.clear(); return true },
    },
    registration: {
      showNotification,
      getNotifications: async (options?: { tag?: string }) => alerts.filter(alert => !options?.tag || alert.tag === options.tag),
    },
    clients, importScripts,
    firebase: {
      initializeApp,
      messaging: () => ({ onBackgroundMessage: (receive: typeof background) => { background = receive } }),
    },
    addEventListener: (name: string, listener: (event: Record<string, unknown>) => void) => listeners.set(name, listener),
  })

  async function event(type: string, fields: Record<string, unknown>) {
    const listener = listeners.get(type)
    if (!listener) throw new Error(`Missing worker listener: ${type}`)
    const pending: Promise<unknown>[] = []
    listener({ ...fields, waitUntil: (promise: Promise<unknown>) => { pending.push(promise) } })
    await Promise.all(pending)
  }
  async function command(data: unknown, source = `${ORIGIN}/`) {
    const postMessage = vi.fn()
    await event('message', { data, source: { url: source }, ports: [{ postMessage }] })
    return postMessage.mock.calls[0]?.[0] as unknown
  }
  async function deliver(data: unknown) {
    if (!background) throw new Error('Missing background message callback')
    await background({ data })
  }
  return { listeners, command, deliver, event, clients, localFocus, foreignFocus, showNotification, alerts, importScripts, initializeApp }
}

describe('Wheeligans push service worker', () => {
  it('loads the reviewed SDK and deliberately does not intercept fetches', () => {
    const worker = workerFixture()
    expect(worker.importScripts).toHaveBeenCalledWith(`${FIREBASE_WEB_SDK}firebase-app-compat.js`, `${FIREBASE_WEB_SDK}firebase-messaging-compat.js`)
    expect(worker.initializeApp).toHaveBeenCalledWith(config.firebase)
    expect(worker.listeners.has('fetch')).toBe(false)
  })

  it('shows only well-formed data messages after local consent and rejects foreign consent commands', async () => {
    const worker = workerFixture()
    await worker.deliver(payload)
    expect(worker.showNotification).not.toHaveBeenCalled()
    const activation = { action: 'activate', registration: { owner: 'player-1', token: 'token-1' } }
    expect(await worker.command(activation, 'https://other.example/')).toBeUndefined()
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true })
    expect(await worker.command(activation)).toEqual({ ok: true })
    await worker.deliver({ ...payload, eventId: 'not-a-job' })
    await worker.deliver({ ...payload, body: '  ' })
    expect(worker.showNotification).not.toHaveBeenCalled()
    await worker.deliver(payload)
    expect(worker.showNotification).toHaveBeenCalledWith(payload.title, expect.objectContaining({
      body: payload.body, tag: `wheeligans-push:${payload.eventId}`, data: { wheeligans: true },
    }))
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true, owner: 'player-1', token: 'token-1' })
  })

  it('revokes display locally, returns the previous registration for server cleanup and closes only owned alerts', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    await worker.deliver(payload)
    const unrelated = { tag: 'unrelated-alert', close: vi.fn() }
    worker.alerts.push(unrelated)
    expect(await worker.command({ action: 'deactivate' })).toEqual({ ok: true, owner: 'player-1', token: 'token-1' })
    expect(worker.alerts[0]?.close).toHaveBeenCalled()
    expect(unrelated.close).not.toHaveBeenCalled()
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true })
    await worker.deliver(payload)
    expect(worker.showNotification).toHaveBeenCalledTimes(1)
  })

  it('focuses or opens only the same-origin game, ignoring URLs in notification data', async () => {
    const worker = workerFixture()
    const notification = { data: { wheeligans: true, url: 'https://other.example/' }, close: vi.fn() }
    await worker.event('notificationclick', { notification })
    expect(notification.close).toHaveBeenCalled()
    expect(worker.localFocus).toHaveBeenCalledTimes(1)
    expect(worker.foreignFocus).not.toHaveBeenCalled()
    expect(worker.clients.openWindow).not.toHaveBeenCalled()
    worker.clients.matchAll.mockResolvedValueOnce([{ url: 'https://other.example/', focus: worker.foreignFocus }])
    await worker.event('notificationclick', { notification })
    expect(worker.clients.openWindow).toHaveBeenCalledWith('/')
    expect(worker.foreignFocus).not.toHaveBeenCalled()
  })
})
