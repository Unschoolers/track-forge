import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({ getPlatform: vi.fn(), getInstalledRelease: vi.fn() }))
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: native.getPlatform },
  registerPlugin: () => native,
}))

const apkRelease = { channel: 'preview', versionCode: 1_091_002, versionName: '2.0.910.2', run: 910, attempt: 2 }

beforeEach(() => {
  vi.resetModules()
  native.getPlatform.mockReset().mockReturnValue('android')
  native.getInstalledRelease.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('installed Android release', () => {
  it.each([
    apkRelease,
    { channel: 'play', versionCode: 1_091_002, versionName: '2.0.910.2' },
    { channel: 'production', versionCode: 3, versionName: '2.0.0-local' },
  ])('caches asynchronous native identity for $channel', async release => {
    native.getInstalledRelease.mockResolvedValue(release)
    const { initializeAndroidRelease, androidRelease } = await import('@/infrastructure/updates/androidRelease')

    await Promise.all([initializeAndroidRelease(), initializeAndroidRelease()])

    expect(androidRelease()).toEqual(release)
    expect(native.getInstalledRelease).toHaveBeenCalledTimes(1)
  })

  it('leaves browser and Windows startup independent of the Android bridge', async () => {
    native.getPlatform.mockReturnValue('web')
    const { initializeAndroidRelease, androidRelease } = await import('@/infrastructure/updates/androidRelease')

    await initializeAndroidRelease()

    expect(androidRelease()).toBeUndefined()
    expect(native.getInstalledRelease).not.toHaveBeenCalled()
  })

  it('retries a transient failure during startup', async () => {
    vi.useFakeTimers()
    native.getInstalledRelease.mockRejectedValueOnce(new Error('Bridge not ready')).mockResolvedValueOnce(apkRelease)
    const { initializeAndroidRelease, androidRelease } = await import('@/infrastructure/updates/androidRelease')
    const startup = initializeAndroidRelease()
    await vi.advanceTimersByTimeAsync(5000)
    await startup
    expect(androidRelease()).toEqual(apkRelease)
    expect(native.getInstalledRelease).toHaveBeenCalledTimes(2)
  })

  it('bounds a hanging bridge and allows a later initialization to succeed', async () => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    native.getInstalledRelease.mockReturnValue(new Promise(() => {}))
    const { initializeAndroidRelease, androidRelease } = await import('@/infrastructure/updates/androidRelease')
    const startup = initializeAndroidRelease()
    await vi.advanceTimersByTimeAsync(4000)
    await startup
    expect(androidRelease()).toBeUndefined()
    expect(native.getInstalledRelease).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(1)
    native.getInstalledRelease.mockResolvedValue(apkRelease)
    await initializeAndroidRelease()
    expect(androidRelease()).toEqual(apkRelease)
  })

  it('recovers the update provider and cloud header after startup failed', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    native.getInstalledRelease.mockResolvedValue({ ...apkRelease, attempt: 100 })
    const { initializeAndroidRelease, androidRelease } = await import('@/infrastructure/updates/androidRelease')
    const startup = initializeAndroidRelease()
    await vi.advanceTimersByTimeAsync(5000)
    await startup
    expect(androidRelease()).toBeUndefined()

    const { createInstalledUpdateProvider } = await import('@/infrastructure/updates/installedUpdateProvider')
    const { createCloudSessionFetch, readInstalledClientBuild } = await import('@/infrastructure/auth/cloudSessionFetch')
    const provider = createInstalledUpdateProvider('https://api.example')
    const storage = { get: () => null, set: () => true, remove: () => true }
    const cloudFetch = createCloudSessionFetch(storage, async () => {
      await initializeAndroidRelease()
      return readInstalledClientBuild()
    })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      tag_name: 'android-build-910-2', assets: [],
    }))
    vi.stubGlobal('fetch', fetcher)
    native.getInstalledRelease.mockResolvedValue(apkRelease)
    await expect(provider?.check()).resolves.toBeNull()
    await cloudFetch('/test')
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('X-TrackForge-Client')).toBe('github/910.2')
  })
})
