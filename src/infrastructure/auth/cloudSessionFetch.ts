import { isDesktop, isPortableDesktop, isSteamDesktop } from '@/infrastructure/updates/desktopDistribution'
import { Capacitor } from '@capacitor/core'
import { androidRelease } from '@/infrastructure/updates/androidRelease'
import type { KeyValueStore } from '@/application/ports/storage'
import { installedClientHeader } from '@/application/updates/clientBuild'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { withInstallationHint } from './installationId'

export function readInstalledClientBuild(): string | undefined {
  if (Capacitor.getPlatform() === 'android') {
    const release = androidRelease()
    if (!release) return undefined
    if (release.channel === 'play') return installedClientHeader('play', 0, 0, release.versionCode)
    return installedClientHeader(release.channel, release.run ?? 0, release.attempt ?? 0, 0)
  }
  if (isDesktop() && !isPortableDesktop() && !isSteamDesktop()) return undefined
  return installedClientHeader(isSteamDesktop() ? 'steam' : import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL,
    Number(import.meta.env.VITE_TRACKFORGE_BUILD_RUN), Number(import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT), 0)
}

export function createCloudSessionFetch(storage: KeyValueStore, build: string | undefined | (() => Promise<string | undefined>)): typeof fetch {
  const versionedFetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    const currentBuild = typeof build === 'function' ? await build() : build
    if (currentBuild) headers.set('X-TrackForge-Client', currentBuild)
    return globalThis.fetch(input, { ...init, headers })
  }
  return withInstallationHint(versionedFetch, storage, TRACKFORGE_API_BASE)
}
