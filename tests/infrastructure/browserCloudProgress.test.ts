import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import { createBrowserCloudProgress } from '@/infrastructure/auth/browserCloudProgress'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import { requireFixture } from '../fixtures/requireFixture'

const origin = 'https://wheeligans.example'
const installation = 'c'.repeat(32)
const time = 1_800_000_000_000
const family = 'a'.repeat(32)
const access = `tf1a.${family}.${'b'.repeat(43)}`
const refresh = `tf1r.${family}.${'c'.repeat(43)}`

vi.mock('@/infrastructure/browserGame', () => ({ BROWSER_GAME_ORIGIN: 'https://wheeligans.example' }))

function browser(url = origin, topLevel = true, secure = true): void {
  const window = { location: new URL(url), isSecureContext: secure }
  vi.stubGlobal('window', Object.assign(window, { top: topLevel ? window : {} }))
}

function fixture() {
  const values = new Map<string, string>([[STORAGE_KEYS.installationId, installation]])
  const storage: KeyValueStore = {
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); return true },
    remove: key => values.delete(key),
  }
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  return { storage, values, fetcher }
}

function session(userId = '123') {
  return Response.json({ userId, accountKind: 'registered', accessToken: access, refreshToken: refresh,
    accessExpiresAt: time + 600_000 })
}

function account(userId = '123') {
  return Response.json({ userId, accountKind: 'registered', progress: null, authOnly: true })
}

beforeEach(() => {
  browser()
  vi.stubEnv('VITE_TRACKFORGE_UPDATE_CHANNEL', 'browser')
  vi.stubEnv('VITE_TRACKFORGE_BUILD_RUN', '4976')
  vi.stubEnv('VITE_TRACKFORGE_BUILD_ATTEMPT', '1')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('rejects browser cloud auth outside the exact secure top-level origin', () => {
  const { storage, fetcher } = fixture()
  browser('https://wheeligans.example.other.example')
  expect(createBrowserCloudProgress(storage)).toBeUndefined()
  browser('http://wheeligans.example')
  expect(createBrowserCloudProgress(storage)).toBeUndefined()
  browser(origin, false)
  expect(createBrowserCloudProgress(storage)).toBeUndefined()
  browser(origin, true, false)
  expect(createBrowserCloudProgress(storage)).toBeUndefined()
  expect(fetcher).not.toHaveBeenCalled()
})

it('withholds OTP if the browser has no valid build metadata', () => {
  const { storage } = fixture()
  vi.stubEnv('VITE_TRACKFORGE_BUILD_RUN', 'invalid')
  expect(createBrowserCloudProgress(storage)).toBeUndefined()
})

it('signs in with email, rotates in the same tab, and does not persist credentials', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(time)
  const { storage, values, fetcher } = fixture()
  fetcher.mockResolvedValueOnce(Response.json({ challengeId: 'test-challenge' }))
    .mockResolvedValueOnce(session()).mockResolvedValueOnce(account())
    .mockResolvedValueOnce(Response.json({ userId: '123', accountKind: 'registered', accessExpiresAt: time + 1_200_000 }))
    .mockResolvedValueOnce(account()).mockResolvedValueOnce(new Response(null, { status: 204 }))
  const client = requireFixture(createBrowserCloudProgress(storage))
  expect(client.emailOnly).toBe(true)
  expect(client.startGuest).toBeUndefined()
  await expect(client.requestEmailCode?.('driver@example.com')).resolves.toEqual({ challengeId: 'test-challenge' })
  await expect(client.verifyEmailCode?.('test-challenge', '123456', false)).resolves.toMatchObject({ userId: '123' })

  now.mockReturnValue(time + 600_000)
  await expect(client.refresh()).resolves.toMatchObject({ userId: '123' })
  expect(fetcher.mock.calls.map(([url]) => String(url).slice(TRACKFORGE_API_BASE.length))).toEqual([
    '/trackforge/auth/email/start', '/trackforge/auth/email/verify', '/trackforge/session?backgrounds=1',
    '/trackforge/auth/refresh', '/trackforge/session?backgrounds=1',
  ])
  const verify = requireFixture(fetcher.mock.calls[1]?.[1])
  expect(Object.fromEntries(new Headers(verify.headers))).toMatchObject({
    'x-trackforge-client': 'github/4976.1', 'x-trackforge-installation': installation,
  })
  expect(verify.credentials).toBe('omit')
  const rotation = JSON.parse(String(fetcher.mock.calls[3]?.[1]?.body)) as { nextAccessToken: string; nextRefreshToken: string }
  expect(new Headers(fetcher.mock.calls[4]?.[1]?.headers).get('Authorization')).toBe(`Bearer ${rotation.nextAccessToken}`)
  expect([...values]).toEqual([[STORAGE_KEYS.installationId, installation]])

  const reopened = requireFixture(createBrowserCloudProgress(storage))
  await expect(reopened.restore?.()).resolves.toBeUndefined()
  expect(fetcher).toHaveBeenCalledTimes(5)
  await client.signOut()
  expect(client.snapshot()).toBeUndefined()
  expect(JSON.parse(String(fetcher.mock.calls[5]?.[1]?.body))).toEqual({ refreshToken: rotation.nextRefreshToken })
})

it('retries a temporary account read without consuming another email code', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(time)
  const { storage, fetcher } = fixture()
  fetcher.mockResolvedValueOnce(session()).mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(account())
  const client = requireFixture(createBrowserCloudProgress(storage))
  await expect(client.verifyEmailCode?.('first', '123456', false)).resolves.toMatchObject({ userId: '123' })
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').at(-1))).toEqual(['verify', 'session', 'session'])
})

it('clears an incomplete sign-in and offers resend when rate limited beyond the retry window', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(time)
  const { storage, fetcher } = fixture()
  fetcher.mockResolvedValueOnce(session()).mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const client = requireFixture(createBrowserCloudProgress(storage))
  await expect(client.verifyEmailCode?.('first', '123456', false)).rejects.toThrow('Resend code')
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).pathname.split('/').at(-1))).toEqual(['verify', 'session', 'logout'])
  expect(client.snapshot()).toBeUndefined()
})

it('accepts a new email sign-in after the previous browser session is revoked', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(time)
  const { storage, fetcher } = fixture()
  fetcher.mockResolvedValueOnce(session()).mockResolvedValueOnce(account())
    .mockResolvedValueOnce(new Response(null, { status: 401 })).mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(session('456')).mockResolvedValueOnce(account('456'))
  const client = requireFixture(createBrowserCloudProgress(storage))
  await expect(client.verifyEmailCode?.('first', '123456', false)).resolves.toMatchObject({ userId: '123' })
  await expect(client.refresh()).rejects.toThrow('Sign-in expired')
  expect(client.snapshot()).toBeUndefined()
  await expect(client.verifyEmailCode?.('second', '123456', false)).resolves.toMatchObject({ userId: '456' })
  expect(JSON.parse(String(fetcher.mock.calls[4]?.[1]?.body))).toEqual({ challengeId: 'second', code: '123456' })
})

it('revokes an email session issued after sign-out begins', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(time)
  const { storage, fetcher } = fixture()
  let complete: ((response: Response) => void) | undefined
  const response = new Promise<Response>(resolve => { complete = resolve })
  fetcher.mockReturnValueOnce(response).mockResolvedValueOnce(new Response(null, { status: 204 }))
  const client = requireFixture(createBrowserCloudProgress(storage))
  const verify = expect(client.verifyEmailCode?.('first', '123456', false)).rejects.toThrow('Sign-in changed')
  await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
  const signOut = client.signOut()
  requireFixture(complete)(session())
  await verify
  await signOut
  expect(client.snapshot()).toBeUndefined()
  expect(fetcher.mock.calls.map(([url]) => String(url).slice(TRACKFORGE_API_BASE.length))).toEqual([
    '/trackforge/auth/email/verify', '/trackforge/auth/logout',
  ])
  expect(JSON.parse(String(fetcher.mock.calls[1]?.[1]?.body))).toEqual({ refreshToken: refresh })
})
