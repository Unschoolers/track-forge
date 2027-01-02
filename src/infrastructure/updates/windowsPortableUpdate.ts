import { desktopBridge, isPortableDesktop } from './desktopDistribution'

export function isPortableWindows(): boolean {
  return isPortableDesktop()
}

/** Open the official EXE URL via Windows ShellExecute/Explorer, never modify the running binary. */
export async function downloadWindowsUpdate(version: string): Promise<void> {
  const bridge = desktopBridge()
  if (!isPortableDesktop() || !bridge?.invoke) throw new Error('Windows desktop update bridge is unavailable.')
  await bridge.invoke('desktop_download_update', { tag: version })
}
