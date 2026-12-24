import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowserPushDevice } from '@/infrastructure/notifications/browserPushDevice'
import { decodeWebPushConfig, workerAddress, type WebPushConfig, WEB_PUSH_WORKER } from '@/infrastructure/notifications/webPushConfig'

const worker = vi.hoisted(() => ({
  ensure: vi.fn(), existing: vi.fn(), command: vi.fn(),
}))
vi.mock('@/infrastructure/notifications/webPushWorkerClient', () => ({
  ensurePushWorker: worker.ensure, existingPushWorker: worker.existing, pushWorkerCommand: worker.command,
}))

const ORIGIN = 'https://wheeligans.whatfees.ca'
const firebase = { apiKey: 'public-key', projectId: 'example-project', appId: '1:123456:web:example', messagingSenderId: '123456' }
const vapidKey = 'B'.repeat(87)
const config: WebPushConfig = { firebase, vapidKey }

describe('public Firebase web configuration', () => {
  it('only passes the public app fields to the worker URL, not extra secrets or the VAPID key', () => {
    const decoded = decodeWebPushConfig(JSON.stringify({ ...firebase, private_key: 'not-public', authDomain: 'unused' }), vapidKey)
    expect(decoded).toEqual(config)
    if (!decoded) throw new Error('Missing Firebase config')
    const url = workerAddress(decoded, ORIGIN)
    expect(url.origin).toBe(ORIGIN)
    expect(url.pathname).toBe(WEB_PUSH_WORKER)
    expect(JSON.parse(url.searchParams.get('config') ?? 'null')).toEqual(firebase)
    expect(url.href).not.toContain('not-public')
    expect(url.searchParams.has('vapidKey')).toBe(false)
  })

  it.each([
    [JSON.stringify({ ...firebase, appId: '1:123456:android:example' }), vapidKey],
    [JSON.stringify({ ...firebase, messagingSenderId: '999' }), vapidKey],
    [JSON.stringify({ ...firebase, apiKey: '' }), vapidKey],
    ['not-json', vapidKey],
    [JSON.stringify(firebase), 'bad-key'],
  ])('rejects invalid web config and VAPID key', (raw, key) => {
    expect(decodeWebPushConfig(raw, key)).toBeUndefined()
  })
})

describe('browser notification device', () => {
  const requestPermission = vi.fn()
  const registration = { active: { scriptURL: workerAddress(config, ORIGIN).href } }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal('navigator', { serviceWorker: {} })
    vi.stubGlobal('Notification', { permission: 'default', requestPermission })
    vi.stubGlobal('PushManager', {})
    vi.stubGlobal('caches', {})
  })

  afterEach(() => vi.unstubAllGlobals())

  it('does not offer notifications when a required browser capability is unavailable', () => {
    vi.stubGlobal('PushManager', undefined)
    expect(createBrowserPushDevice(config)).toBeUndefined()
    expect(requestPermission).not.toHaveBeenCalled()
    expect(worker.ensure).not.toHaveBeenCalled()
  })

  it('reads existing consent without prompting, and asks for permission only from an explicit request', async () => {
    worker.existing.mockResolvedValueOnce(undefined)
    requestPermission.mockResolvedValueOnce('denied')
    const device = createBrowserPushDevice(config)
    if (!device) throw new Error('Missing browser notification device')
    expect(await device.state()).toEqual({ available: true, permitted: false })
    expect(requestPermission).not.toHaveBeenCalled()
    expect(worker.ensure).not.toHaveBeenCalled()
    expect(await device.requestNotificationPermission()).toEqual({ permitted: false })
    await expect(device.getToken()).rejects.toThrow(/permission/)
    expect(worker.ensure).not.toHaveBeenCalled()
  })

  it('returns existing opt-in and revokes local display without loading the messaging SDK', async () => {
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission })
    worker.existing.mockResolvedValue(registration)
    worker.command.mockResolvedValue({ owner: 'owner1', token: 'token1' })
    const device = createBrowserPushDevice(config)
    if (!device) throw new Error('Missing browser notification device')
    expect(await device.state()).toEqual({ available: true, permitted: true, owner: 'owner1', token: 'token1' })
    expect(worker.command).toHaveBeenLastCalledWith(registration, { action: 'state' })
    expect(await device.deactivate()).toEqual({ owner: 'owner1', token: 'token1' })
    expect(worker.command).toHaveBeenLastCalledWith(registration, { action: 'deactivate' })
    expect(worker.ensure).not.toHaveBeenCalled()
    expect(requestPermission).not.toHaveBeenCalled()
  })
})
