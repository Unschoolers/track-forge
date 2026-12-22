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

afterEach(() => { vi.restoreAllMocks() })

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

  it.each(['invalid', 'unavailable'])('reports an %s release once and permits startup', async failure => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    if (failure === 'invalid') native.getInstalledRelease.mockResolvedValue({ ...apkRelease, attempt: 100 })
    else native.getInstalledRelease.mockRejectedValue(new Error('Bridge unavailable'))
    const { initializeAndroidRelease, androidRelease } = await import('@/infrastructure/updates/androidRelease')

    await initializeAndroidRelease()
    await initializeAndroidRelease()

    expect(androidRelease()).toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
    expect(native.getInstalledRelease).toHaveBeenCalledTimes(1)
  })
})
