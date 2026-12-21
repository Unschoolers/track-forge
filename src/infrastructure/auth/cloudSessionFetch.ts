import type { KeyValueStore } from '@/application/ports/storage'
import { installedClientHeader } from '@/application/updates/clientBuild'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { withInstallationHint } from './installationId'

export function readInstalledClientBuild(): string | undefined {
  return installedClientHeader(import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL,
    Number(import.meta.env.VITE_TRACKFORGE_BUILD_RUN), Number(import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT),
    Number(import.meta.env.VITE_TRACKFORGE_PLAY_VERSION_CODE))
}

export function createCloudSessionFetch(storage: KeyValueStore, build: string | undefined): typeof fetch {
  const versionedFetch: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers)
    if (build) headers.set('X-TrackForge-Client', build)
    return globalThis.fetch(input, { ...init, headers })
  }
  return withInstallationHint(versionedFetch, storage, TRACKFORGE_API_BASE)
}
