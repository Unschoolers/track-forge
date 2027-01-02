import { afterEach, expect, it, vi } from 'vitest'
import { initializeDesktopDistribution, isSteamDesktop, isPortableDesktop } from '@/infrastructure/updates/desktopDistribution'
import { isPortableWindows, downloadWindowsUpdate } from '@/infrastructure/updates/windowsPortableUpdate'

afterEach(async () => {
  vi.unstubAllGlobals()
  await initializeDesktopDistribution()
})

it.each(['portable', 'steam', 'unrecognized'] as const)('uses only the native distribution: %s', async channel => {
  const invoke = vi.fn().mockResolvedValue(channel)
  vi.stubGlobal('__TAURI__', { core: { invoke } })
  await initializeDesktopDistribution()
  expect(isSteamDesktop()).toBe(channel === 'steam')
  expect(isPortableDesktop()).toBe(channel === 'portable')
  expect(isPortableWindows()).toBe(channel === 'portable')
  if (channel !== 'portable') {
    await expect(downloadWindowsUpdate('android-build-999-1')).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalledWith('desktop_download_update', expect.anything())
  }
})

it('never treats a failed native discovery as the portable release', async () => {
  vi.stubGlobal('__TAURI__', { core: { invoke: vi.fn().mockRejectedValue(new Error('bridge failed')) } })
  await initializeDesktopDistribution()
  expect(isPortableWindows()).toBe(false)
  expect(isSteamDesktop()).toBe(false)
})
