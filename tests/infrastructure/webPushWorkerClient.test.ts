import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { consumeBrowserPushTap, ensurePushWorker, existingPushWorker, pushWorkerCommand, watchBrowserPushTap, type WorkerCommand } from '@/infrastructure/notifications/webPushWorkerClient'
import { workerAddress, type WebPushConfig } from '@/infrastructure/notifications/webPushConfig'

const ORIGIN = 'https://wheeligans.whatfees.ca'
const config: WebPushConfig = {
  firebase: { apiKey: 'public-key', projectId: 'example-project', appId: '1:123456:web:example', messagingSenderId: '123456' },
  vapidKey: 'B'.repeat(87),
}
const address = workerAddress(config, ORIGIN).href

function registrationFor(scriptURL: string) {
  const post = vi.fn<(command: WorkerCommand, transfer: MessagePort[]) => void>()
  const registration = { active: { scriptURL, postMessage: post } } as unknown as ServiceWorkerRegistration
  return { registration, post }
}

describe('browser push worker lifecycle and replies', () => {
  beforeEach(() => {
    const browser = { location: { origin: ORIGIN }, isSecureContext: true, get top(): object { return browser } }
    vi.stubGlobal('window', browser)
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('refuses to replace another service worker for the game scope', async () => {
    const { registration } = registrationFor(`${ORIGIN}/other.js`)
    const register = vi.fn()
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: vi.fn().mockResolvedValue(registration), register } })
    expect(await existingPushWorker()).toBeUndefined()
    await expect(ensurePushWorker(config)).rejects.toThrow(/Another browser service worker/)
    expect(register).not.toHaveBeenCalled()
  })

  it('does not trust a matching script path on a different origin', async () => {
    const { registration, post } = registrationFor(address.replace(ORIGIN, 'https://other.example'))
    const register = vi.fn()
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: vi.fn().mockResolvedValue(registration), register } })
    expect(await existingPushWorker()).toBeUndefined()
    await expect(pushWorkerCommand(registration, { action: 'state' })).rejects.toThrow(/worker unavailable/)
    await expect(ensurePushWorker(config)).rejects.toThrow(/Another browser service worker/)
    expect(post).not.toHaveBeenCalled()
    expect(register).not.toHaveBeenCalled()
  })

  it('registers only its same-origin worker and uses the expected active script', async () => {
    const { registration } = registrationFor(address)
    const register = vi.fn().mockResolvedValue(registration)
    vi.stubGlobal('navigator', { serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue(undefined), register, ready: Promise.resolve(registration),
    } })
    expect(await ensurePushWorker(config)).toBe(registration)
    expect(register).toHaveBeenCalledWith(address, { scope: '/' })
  })

  it('reuses an already running matching worker without replacing it', async () => {
    const { registration } = registrationFor(address)
    const register = vi.fn()
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: vi.fn().mockResolvedValue(registration), register } })
    expect(await ensurePushWorker(config)).toBe(registration)
    expect(register).not.toHaveBeenCalled()
  })

  it('returns only a complete token-owner pair and rejects malformed replies', async () => {
    const { registration, post } = registrationFor(address)
    function respond(value: unknown) {
      post.mockImplementationOnce((_command, transfer) => {
        const port = transfer[0]
        if (!port) throw new Error('Missing reply port')
        port.postMessage(value)
      })
    }
    respond({ ok: true, owner: 'player-1', token: 'token-1' })
    expect(await pushWorkerCommand(registration, { action: 'state' })).toEqual({ owner: 'player-1', token: 'token-1' })
    respond({ ok: true, token: 'missing-owner' })
    await expect(pushWorkerCommand(registration, { action: 'state' })).rejects.toThrow(/Invalid notification worker registration/)
    respond({ ok: false })
    await expect(pushWorkerCommand(registration, { action: 'deactivate' })).rejects.toThrow(/could not be updated/)
  })

  it('times out a worker that never responds instead of leaving the opt-in action stuck', async () => {
    const { registration } = registrationFor(address)
    vi.useFakeTimers()
    const pending = expect(pushWorkerCommand(registration, { action: 'state' })).rejects.toThrow(/did not respond/)
    await vi.advanceTimersByTimeAsync(15_000)
    await pending
  })

  it('reads a tap only from the existing owned worker without registering one', async () => {
    const { registration, post } = registrationFor(address)
    const getRegistration = vi.fn().mockResolvedValue(registration)
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration } })
    const tap = { type: 'challenge.received', targetId: `1735160000000:${'a'.repeat(64)}`, recipientId: '1234' }
    post.mockImplementationOnce((_command, [port]) => port?.postMessage({ ok: true, tap }))
    expect(await consumeBrowserPushTap()).toEqual(tap)
    expect(post).toHaveBeenCalledExactlyOnceWith({ action: 'consume-tap' }, expect.any(Array))
    getRegistration.mockResolvedValueOnce(registrationFor(`${ORIGIN}/other.js`).registration)
    expect(await consumeBrowserPushTap()).toBeUndefined()
    expect(post).toHaveBeenCalledOnce()
  })

  it('ignores browser taps when service workers are unavailable or the page is framed', async () => {
    vi.stubGlobal('navigator', {})
    expect(await consumeBrowserPushTap()).toBeUndefined()
    watchBrowserPushTap(vi.fn())()

    vi.stubGlobal('window', { location: { origin: ORIGIN }, isSecureContext: true, top: {} })
    const addEventListener = vi.fn()
    const getRegistration = vi.fn()
    vi.stubGlobal('navigator', { serviceWorker: { addEventListener, getRegistration } })
    expect(await consumeBrowserPushTap()).toBeUndefined()
    watchBrowserPushTap(vi.fn())()
    expect(getRegistration).not.toHaveBeenCalled()
    expect(addEventListener).not.toHaveBeenCalled()
  })

  it('wakes only from the active owned worker and cleans up the listener', async () => {
    const { registration } = registrationFor(address)
    const getRegistration = vi.fn().mockResolvedValue(registration)
    const addEventListener = vi.fn<(type: string, listener: (event: { source: unknown; data: unknown }) => Promise<void>) => void>()
    const removeEventListener = vi.fn()
    vi.stubGlobal('navigator', { serviceWorker: { addEventListener, getRegistration, removeEventListener } })
    const wake = vi.fn()
    const stop = watchBrowserPushTap(wake)
    const receive = addEventListener.mock.calls[0]?.[1]
    if (!receive) throw new Error('Missing browser push listener')
    const data = 'wheeligans-push-tap'
    await receive({ data: 'other-message', source: registration.active })
    await receive({ data, source: registrationFor(address).registration.active })
    expect(wake).not.toHaveBeenCalled()
    await receive({ data, source: registration.active })
    expect(wake).toHaveBeenCalledOnce()

    const pending = receive({ data, source: registration.active })
    stop()
    await pending
    expect(removeEventListener).toHaveBeenCalledExactlyOnceWith('message', receive)
    expect(wake).toHaveBeenCalledOnce()
  })
})
