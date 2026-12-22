import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { createInstalledUpdateProvider } from '@/infrastructure/updates/installedUpdateProvider'
import { readInstalledClientBuild } from '@/infrastructure/auth/cloudSessionFetch'

const platform = vi.hoisted(() => ({ name: 'android', release: vi.fn(), windows: false }))

vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => platform.name } }))
vi.mock('@/infrastructure/updates/androidRelease', () => ({ androidRelease: platform.release, initializeAndroidRelease: async () => {} }))
vi.mock('@/infrastructure/updates/windowsPortableUpdate', () => ({ isPortableWindows: () => platform.windows }))

const api = 'https://api.example'

beforeEach(() => {
  platform.name = 'android'
  platform.release.mockReset()
  platform.windows = false
  vi.stubEnv('VITE_TRACKFORGE_BUILD_RUN', '999')
  vi.stubEnv('VITE_TRACKFORGE_BUILD_ATTEMPT', '1')
  vi.stubEnv('VITE_TRACKFORGE_UPDATE_CHANNEL', 'production')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('uses the installed Play version for both the API compatibility header and update request', async () => {
  platform.release.mockReturnValue({ channel: 'play', versionCode: 1503701, versionName: '2.0.5037.1' })
  vi.stubEnv('VITE_TRACKFORGE_PLAY_VERSION_CODE', '9000000')
  expect(readInstalledClientBuild()).toBe('play/1503701')
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ required: true, minimum: '1503702' }))
  vi.stubGlobal('fetch', fetcher)
  const provider = requireFixture(createInstalledUpdateProvider(api))
  await expect(provider.check()).resolves.toMatchObject({ store: 'play', version: 'play-1503702' })
  expect(fetcher).toHaveBeenCalledWith(`${api}/trackforge/client-version`, expect.objectContaining({
    headers: { 'X-TrackForge-Client': 'play/1503701' },
  }))
})

it('uses the installed APK release number and channel regardless of bundle metadata', async () => {
  platform.release.mockReturnValue({ channel: 'preview', versionCode: 1053301, versionName: '2.0.533.1', run: 533, attempt: 1 })
  expect(readInstalledClientBuild()).toBe('github/533.1')
  const tag = 'android-build-534-1'
  const name = 'trackforge-preview.apk'
  const url = `https://github.com/Unschoolers/track-forge/releases/download/${tag}/${name}`
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    tag_name: tag, assets: [{ name, browser_download_url: url }],
  })))
  await expect(requireFixture(createInstalledUpdateProvider(api)).check()).resolves.toMatchObject({ apkUrl: url })
})

it('never substitutes the bundled release number for unavailable native metadata or a local Android build', async () => {
  expect(readInstalledClientBuild()).toBeUndefined()
  await expect(requireFixture(createInstalledUpdateProvider(api)).check()).rejects.toThrow('Installed Android release is unavailable.')
  platform.release.mockReturnValue({ channel: 'production', versionCode: 3, versionName: '2.0.0-local' })
  expect(readInstalledClientBuild()).toBeUndefined()
  expect(createInstalledUpdateProvider(api)).toBeUndefined()
})

it('keeps the existing browser and Windows release contract', () => {
  platform.name = 'web'
  expect(readInstalledClientBuild()).toBe('github/999.1')
  expect(createInstalledUpdateProvider(api)).toBeUndefined()
  platform.windows = true
  expect(readInstalledClientBuild()).toBe('github/999.1')
  expect(createInstalledUpdateProvider(api)).toBeDefined()
})
