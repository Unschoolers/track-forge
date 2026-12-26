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
const pushTag = `wheeligans-push:${payload.eventId}`

function workerFixture(records = new Map<string, Response>()) {
  const listeners = new Map<string, (event: Record<string, unknown>) => void>()
  const alerts: { tag: string; data?: unknown; close: ReturnType<typeof vi.fn> }[] = []
  const showNotification = vi.fn(async (_title: string, options: NotificationOptions) => {
    alerts.push({ tag: options.tag ?? '', data: options.data, close: vi.fn() })
  })
  const localFocus = vi.fn()
  const localPost = vi.fn()
  const otherFocus = vi.fn()
  const clients = {
    matchAll: vi.fn().mockResolvedValue([
      { url: 'https://other.example/', frameType: 'top-level', focus: otherFocus },
      { url: `${ORIGIN}/`, frameType: 'nested', focus: otherFocus },
      { url: `${ORIGIN}/privacy.html`, frameType: 'top-level', focus: otherFocus },
      { url: `${ORIGIN}/`, frameType: 'top-level', focus: localFocus, postMessage: localPost },
    ]),
    openWindow: vi.fn(),
  }
  const unsubscribe = vi.fn().mockResolvedValue(true)
  const warn = vi.fn()
  const importScripts = vi.fn()
  const initializeApp = vi.fn()
  let background: ((message: { data: unknown }) => Promise<unknown>) | undefined
  runInNewContext(readFileSync('public/wheeligans-push-sw.js', 'utf8'), {
    URL, Response, console: { warn },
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
      pushManager: { getSubscription: async () => ({ unsubscribe }) },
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
  async function command(data: unknown, source = `${ORIGIN}/`, frameType = 'top-level') {
    const postMessage = vi.fn()
    await event('message', { data, source: { url: source, frameType }, ports: [{ postMessage }] })
    return postMessage.mock.calls[0]?.[0] as unknown
  }
  async function deliver(data: unknown) {
    if (!background) throw new Error('Missing background message callback')
    await background({ data })
  }
  function corruptConsent() {
    records.set(`${ORIGIN}/__wheeligans-push-consent-v1`, new Response('invalid'))
  }
  return { listeners, command, deliver, event, clients, localFocus, localPost, otherFocus, showNotification, alerts, importScripts, initializeApp, unsubscribe, warn, corruptConsent }
}

function deferred() {
  let resolve: (() => void) | undefined
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, finish: () => { if (!resolve) throw new Error('Missing promise resolver'); resolve() } }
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
      body: payload.body, tag: pushTag, data: { wheeligans: true, owner: 'player-1', tap: { type: 'manual' } },
    }))
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true, owner: 'player-1', token: 'token-1' })
  })

  it('does not show a recipient-scoped private notification for another account', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    await worker.deliver({ ...payload, recipientId: 'player-2' })
    await worker.deliver({ ...payload, recipientId: ' ' })
    expect(worker.showNotification).not.toHaveBeenCalled()
    await worker.deliver({ ...payload, recipientId: 'player-1' })
    expect(worker.showNotification).toHaveBeenCalledOnce()
  })

  it('revokes display locally, returns the previous registration for server cleanup and closes only owned alerts', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    await worker.deliver(payload)
    const unrelated = { tag: 'unrelated-alert', close: vi.fn() }
    worker.alerts.push(unrelated)
    expect(await worker.command({ action: 'deactivate' })).toEqual({ ok: true, owner: 'player-1', token: 'token-1' })
    expect(worker.alerts[0]?.close).toHaveBeenCalled()
    expect(worker.unsubscribe).toHaveBeenCalledTimes(1)
    expect(unrelated.close).not.toHaveBeenCalled()
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true })
    await worker.deliver(payload)
    expect(worker.showNotification).toHaveBeenCalledTimes(1)
  })

  it('clears corrupted local consent and still attempts subscription cleanup', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    await worker.deliver(payload)
    worker.corruptConsent()
    expect(await worker.command({ action: 'deactivate' })).toEqual({ ok: true })
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true })
    expect(worker.unsubscribe).toHaveBeenCalled()
    expect(worker.alerts[0]?.close).toHaveBeenCalled()
    expect(worker.warn).toHaveBeenCalledWith(expect.stringContaining('consent'))
  })

  it('returns the registration for server cleanup even when browser unsubscribe fails', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    worker.unsubscribe.mockRejectedValueOnce(new Error('private transport details'))
    expect(await worker.command({ action: 'deactivate' })).toEqual({ ok: true, owner: 'player-1', token: 'token-1' })
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true })
    expect(worker.warn).toHaveBeenCalledWith('Browser push subscription could not be removed.')
  })

  it('retracts the alert when post-display consent verification fails', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    worker.showNotification.mockImplementationOnce(async (_title, options) => {
      worker.alerts.push({ tag: options.tag ?? '', close: vi.fn() })
      worker.corruptConsent()
    })
    await expect(worker.deliver(payload)).rejects.toThrow()
    expect(worker.alerts[0]?.close).toHaveBeenCalled()
  })

  it('serializes display and opt-out so an in-flight delivery cannot remain visible', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    const shown = deferred()
    const finish = deferred()
    worker.showNotification.mockImplementationOnce(async (_title, options) => {
      shown.finish()
      await finish.promise
      worker.alerts.push({ tag: options.tag ?? '', close: vi.fn() })
    })
    const delivery = worker.deliver(payload)
    await shown.promise
    const revocation = worker.command({ action: 'deactivate' })
    await new Promise<void>(resolve => setImmediate(resolve))
    const earlyUnsubscribeCount = worker.unsubscribe.mock.calls.length
    finish.finish()
    await Promise.all([delivery, revocation])
    expect(earlyUnsubscribeCount).toBe(0)
    expect(worker.unsubscribe).toHaveBeenCalledTimes(1)
    expect(worker.alerts[0]?.close).toHaveBeenCalled()
    expect(await worker.command({ action: 'state' })).toEqual({ ok: true })
  })

  it('focuses and wakes only the top-level game, which consumes the validated tap once', async () => {
    const worker = workerFixture()
    const tap = { type: 'challenge.received', targetId: `1735160000000:${'a'.repeat(64)}`, recipientId: 'player-1' }
    await worker.command({ action: 'activate', registration: { owner: tap.recipientId, token: 'token-1' } })
    await worker.deliver({ ...payload, ...tap, url: 'https://other.example/' })
    const notification = worker.alerts[0]
    await worker.event('notificationclick', { notification })
    expect(notification?.close).toHaveBeenCalledOnce()
    expect(worker.localFocus).toHaveBeenCalledTimes(1)
    expect(worker.localPost).toHaveBeenCalledExactlyOnceWith('wheeligans-push-tap')
    expect(worker.otherFocus).not.toHaveBeenCalled()
    expect(worker.clients.openWindow).not.toHaveBeenCalled()
    const consume = { action: 'consume-tap' }
    expect(await worker.command(consume, `${ORIGIN}/`, 'nested')).toBeUndefined()
    expect(await worker.command(consume, `${ORIGIN}/privacy.html`)).toBeUndefined()
    expect(await Promise.all([worker.command(consume), worker.command(consume)])).toEqual([{ ok: true, tap }, { ok: true }])
  })

  it('opens the fixed game root and retains only the latest tap across a cold worker start', async () => {
    const records = new Map<string, Response>()
    const worker = workerFixture(records)
    worker.clients.matchAll.mockResolvedValue([])
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    await worker.deliver({ ...payload, type: 'cup.started', targetId: 'cup-1' })
    await worker.event('notificationclick', { notification: worker.alerts[0] })
    await worker.deliver({ ...payload, type: 'season.started', targetId: 'https://other.example/' })
    await worker.event('notificationclick', { notification: worker.alerts[1] })
    expect(worker.clients.openWindow).toHaveBeenCalledWith('/')
    const restarted = workerFixture(records)
    await restarted.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-refreshed' } })
    expect(await restarted.command({ action: 'consume-tap' })).toEqual({ ok: true, tap: { type: 'season.started' } })
  })

  it('drops pending taps and blocks old account alerts after switching accounts or revoking consent', async () => {
    const worker = workerFixture()
    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    await worker.deliver({ ...payload, type: 'cup.started' })
    const notification = worker.alerts[0]
    await worker.event('notificationclick', { notification })
    await worker.command({ action: 'activate', registration: { owner: 'player-2', token: 'token-2' } })
    await worker.event('notificationclick', { notification })
    expect(await worker.command({ action: 'consume-tap' })).toEqual({ ok: true })

    await worker.deliver({ ...payload, type: 'cup.started' })
    const currentNotification = worker.alerts[1]
    await worker.event('notificationclick', { notification: currentNotification })
    await worker.command({ action: 'deactivate' })
    await worker.event('notificationclick', { notification: currentNotification })
    expect(await worker.command({ action: 'consume-tap' })).toEqual({ ok: true })
    expect(worker.localFocus).toHaveBeenCalledTimes(2)
  })

  it('treats owned legacy alerts as a generic inbox tap only with current consent', async () => {
    const worker = workerFixture()
    const legacy = { tag: pushTag, data: { wheeligans: true, url: 'https://other.example/' }, close: vi.fn() }
    await worker.event('notificationclick', { notification: legacy })
    expect(worker.localFocus).not.toHaveBeenCalled()

    await worker.command({ action: 'activate', registration: { owner: 'player-1', token: 'token-1' } })
    const unrelated = { ...legacy, tag: 'other-alert', close: vi.fn() }
    await worker.event('notificationclick', { notification: unrelated })
    expect(unrelated.close).not.toHaveBeenCalled()
    await worker.event('notificationclick', { notification: legacy })
    expect(await worker.command({ action: 'consume-tap' })).toEqual({ ok: true, tap: { type: 'manual' } })
    expect(worker.localFocus).toHaveBeenCalledOnce()
  })
})
