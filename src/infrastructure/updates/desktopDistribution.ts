interface DesktopBridge {
  readonly core?: { invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown> }
}

type DesktopDistribution = 'portable' | 'steam' | 'unknown'
let distribution: DesktopDistribution = 'unknown'

export function isSteamDesktop(): boolean { return isDesktop() && distribution === 'steam' }

export function desktopBridge() {
  return typeof window === 'undefined' ? undefined : (window as Window & { __TAURI__?: DesktopBridge }).__TAURI__?.core
}

export function isDesktop(): boolean { return typeof desktopBridge()?.invoke === 'function' }

/** Native executable decides the channel before constructing update or billing providers. */
export async function initializeDesktopDistribution(): Promise<void> {
  distribution = 'unknown'
  const bridge = desktopBridge()
  if (!bridge?.invoke) return
  let timeout: number | undefined
  try {
    const value = await Promise.race([bridge.invoke('desktop_distribution'), new Promise<undefined>(resolve => {
      timeout = window.setTimeout(resolve, 1500)
    })])
    distribution = value === 'portable' || value === 'steam' ? value : 'unknown'
  } catch {
    distribution = 'unknown'
  } finally {
    window.clearTimeout(timeout)
  }
}

export function isPortableDesktop(): boolean { return isDesktop() && distribution === 'portable' }
