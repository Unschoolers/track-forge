import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminPushNotificationsHandler, pushDevicesHandler } from '../../src/notifications/notificationRoutes.js'
import { ADMIN_ORIGIN, authorizeModerator } from '../../src/admin/adminIdentity.js'
import { gamePrincipal } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/http.js'
import { readPushRules, recentNotificationJobs, writePushRule } from '../../src/notifications/notificationStore.js'
import { registerPushDevice, unregisterPushDevice } from '../../src/notifications/pushDeviceStore.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/admin/adminIdentity.js', () => ({ ADMIN_ORIGIN: 'https://unschoolers.github.io', authorizeModerator: vi.fn() }))
vi.mock('../../src/auth/auth.js', () => ({ gamePrincipal: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn(() => ({ databaseId: 'test', googleClientId: 'client' })) }))
vi.mock('../../src/notifications/fcmProvider.js', () => ({ isFcmConfigured: () => false }))
vi.mock('../../src/notifications/notificationStore.js', () => ({
  cancelNotificationJob: vi.fn(), createNotificationJob: vi.fn(), readPushRules: vi.fn(), recentNotificationJobs: vi.fn(), writePushRule: vi.fn(),
}))
vi.mock('../../src/notifications/pushDeviceStore.js', () => ({
  decodePushDevice: () => ({ token: 'token', platform: 'android' }), registerPushDevice: vi.fn(), unregisterPushDevice: vi.fn(),
}))

const context = { error: vi.fn() } as unknown as InvocationContext
const request = (method: string, body: unknown = {}, origin = ADMIN_ORIGIN) => ({
  method, headers: new Headers({ origin }), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs() })

it('authorizes the admin origin and owner before accessing the event rules', async () => {
  expect(await adminPushNotificationsHandler(request('GET', {}, 'https://evil.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(authorizeModerator).mockRejectedValueOnce(new HttpError(403, 'Owner required.'))
  expect(await adminPushNotificationsHandler(request('POST'), context)).toMatchObject({ status: 403 })
  expect(readPushRules).not.toHaveBeenCalled()
  expect(writePushRule).not.toHaveBeenCalled()
})

it('saves a validated event rule and reports safe status without credentials', async () => {
  vi.mocked(readPushRules).mockResolvedValue([])
  vi.mocked(recentNotificationJobs).mockResolvedValue([])
  const rule = { type: 'cup.started', enabled: true, title: 'Ready', body: '{{name}} is live.' }
  expect(await adminPushNotificationsHandler(request('POST', { action: 'save-rule', rule }), context)).toMatchObject({
    status: 200, jsonBody: { providerConfigured: false, rules: [], recent: [] },
  })
  expect(writePushRule).toHaveBeenCalledWith({ databaseId: 'test', googleClientId: 'client' }, rule)
})

it('binds registration and deletion exclusively to the authenticated principal', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', ADMIN_ORIGIN)
  vi.mocked(gamePrincipal).mockResolvedValue({ userId: '123', kind: 'registered' })
  const body = { token: 'token', platform: 'android', userId: 'victim' }
  expect(await pushDevicesHandler(request('POST', body), context)).toMatchObject({ status: 200, jsonBody: { registered: true } })
  expect(await pushDevicesHandler(request('DELETE', body), context)).toMatchObject({ status: 200, jsonBody: { registered: false } })
  expect(registerPushDevice).toHaveBeenCalledWith({ databaseId: 'test', googleClientId: 'client' }, '123', { token: 'token', platform: 'android' }, expect.any(Number))
  expect(unregisterPushDevice).toHaveBeenCalledWith({ databaseId: 'test', googleClientId: 'client' }, '123', { token: 'token', platform: 'android' })
})

it('does not register an unauthenticated device', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', ADMIN_ORIGIN)
  vi.mocked(gamePrincipal).mockRejectedValueOnce(new HttpError(401, 'Sign-in required.'))
  expect(await pushDevicesHandler(request('POST'), context)).toMatchObject({ status: 401 })
  expect(registerPushDevice).not.toHaveBeenCalled()
})
