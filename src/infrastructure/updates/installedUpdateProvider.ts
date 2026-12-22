import { Capacitor } from '@capacitor/core'
import { GitHubUpdateProvider, PlayUpdateProvider, type UpdateProvider } from '@/application/updates/updateProvider'
import { androidRelease } from './androidRelease'
import { isPortableWindows } from './windowsPortableUpdate'

/** Android update selection uses the installed binary, even when game assets change. */
export function createInstalledUpdateProvider(baseUrl: string): UpdateProvider | undefined {
  if (Capacitor.getPlatform() === 'android') {
    const release = androidRelease()
    if (release?.channel === 'play') return new PlayUpdateProvider(baseUrl, release.versionCode)
    if (release?.run !== undefined && release.attempt !== undefined) {
      return new GitHubUpdateProvider(release.run, release.attempt, undefined, 'android', release.channel)
    }
    return undefined
  }
  if (!isPortableWindows()) return undefined
  return new GitHubUpdateProvider(
    Number(import.meta.env.VITE_TRACKFORGE_BUILD_RUN), Number(import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT),
    undefined, 'windows', import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL === 'preview' ? 'preview' : 'production',
  )
}
