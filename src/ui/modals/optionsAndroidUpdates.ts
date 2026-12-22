import { GAME_NAME } from '@/domain/gameBrand'
import { registerPlugin } from '@capacitor/core'
import type { AndroidRelease } from '@/infrastructure/updates/androidRelease'
import { hasPendingUpdateWrites } from '@/application/updates/updatePersistenceGate'
import { GitHubUpdateProvider, type UpdateInfo } from '@/application/updates/updateProvider'
import { button, element } from '@/ui/dom'
import type { ModalFrame } from './modalFrame'
import { appendUpdateShell, createUpdateCheck, createUpdateNotes, createUpdateShell, installedBuild, updateError } from './optionsUpdateShared'

type DownloadState = { downloadId: number; version: string; downloaded: number; total: number; state: 'pending' | 'downloading' | 'paused' | 'complete' | 'failed'; reason?: number; reasonMessage?: string }
const STALL_MS = 30_000
const updates = registerPlugin<{ download(options: { url: string; version: string }): Promise<{ downloadId: number }>; progress(options: { downloadId: number }): Promise<DownloadState>; current(): Promise<DownloadState | { state: 'none' }>; cancel(): Promise<void>; openBrowser(options: { version: string }): Promise<void>; install(): Promise<{ state: 'permission-required' | 'installer-opened' }> }>('TrackForgeUpdates')

function createBrowserAction(version: () => string, status: HTMLElement): HTMLButtonElement {
  const open = button('DOWNLOAD IN BROWSER', 'browser-update', () => {
    if (hasPendingUpdateWrites()) { status.textContent = 'Saving your race result. Please wait before installing the update.'; return }
    open.disabled = true
    void updates.openBrowser({ version: version() }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not open browser download.')
    }).finally(() => { open.disabled = false })
  }, 'button')
  return open
}

function createDownloadView(panel: HTMLElement, status: HTMLElement, remove: () => Promise<void>) {
  const progress = document.createElement('progress')
  progress.setAttribute('aria-label', 'APK download progress')
  progress.max = 100
  const progressText = element('p', 'modal-subtitle', '')
  const install = button('INSTALL UPDATE', 'install-update', () => {
    if (hasPendingUpdateWrites()) { status.textContent = 'Saving your race result. Please wait before installing the update.'; return }
    install.disabled = true
    status.textContent = 'Preparing verified Android update…'
    void updates.install().then(result => {
      status.textContent = result.state === 'permission-required'
        ? `Allow installs from ${GAME_NAME} in Android Settings, then return and tap INSTALL UPDATE again.`
        : 'Android installer requested. Confirm installation in the Android prompt.'
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not open installer.')
    }).finally(() => { install.disabled = false })
  }, 'button button-primary')
  let version = ''
  const browser = createBrowserAction(() => version, status)
  const cancel = button('REMOVE DOWNLOAD', 'cancel-update', () => {
    cancel.disabled = true
    void remove().catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not remove download.')
    }).finally(() => { cancel.disabled = false })
  }, 'button')
  const render = (state: DownloadState, stalled: boolean) => {
    version = state.version
    const { downloaded, total } = state
    if (total > 0) {
      const percent = Math.min(100, Math.round(downloaded * 100 / total))
      progress.value = percent
      progressText.textContent = `${percent}% · ${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`
    } else {
      progress.removeAttribute('value')
      progressText.textContent = `${(downloaded / 1048576).toFixed(1)} MB downloaded`
    }
    const reason = state.reasonMessage ? ` — ${state.reasonMessage} (code ${state.reason ?? 'unknown'})` : ''
    status.textContent = `Update ${state.version}: ${state.state}${reason}`
    const controls = [progress, progressText, ...(state.state === 'complete' ? [install] : [browser]), cancel]
    // Polling changes values, not the identity of the optical controls.
    if (panel.children.length !== controls.length ||
        controls.some((control, index) => panel.children[index] !== control)) panel.replaceChildren(...controls)
    if (state.state === 'complete') {
      progress.value = 100
      progressText.textContent = 'Download complete. Ready to install.'
    } else if (state.state === 'failed') {
      progressText.textContent = 'Download failed. Remove it to retry, or download in your browser.'
    } else if (stalled) {
      progressText.textContent += ' · No progress for 30 seconds. Try the browser or remove to retry.'
    }
  }
  return { render }
}

function isDownloading(state: DownloadState): boolean {
  return state.state !== 'complete' && state.state !== 'failed'
}

function createDownloadSession(panel: HTMLElement, status: HTMLElement, setNotesTarget: (version: string) => void, onEmpty: () => void) {
  let active: DownloadState | null = null
  let timer: number | undefined
  let pollingGeneration: number | null = null
  let removing = false
  let generation = 0
  let lastProgressAt = Date.now()
  const stop = () => {
    if (timer !== undefined) window.clearInterval(timer)
    timer = undefined
  }
  const clear = () => {
    stop()
    active = null
    panel.replaceChildren()
    onEmpty()
  }
  const remove = async () => {
    removing = true
    generation++
    stop()
    try {
      await updates.cancel()
      clear()
    } catch (error) {
      if (active && isDownloading(active)) monitor()
      throw error
    } finally { removing = false }
  }
  const view = createDownloadView(panel, status, remove)
  const render = (state: DownloadState) => {
    if (!panel.isConnected) { stop(); return }
    const now = Date.now()
    if (!active || active.downloadId !== state.downloadId || active.downloaded !== state.downloaded) lastProgressAt = now
    active = state
    setNotesTarget(state.version)
    view.render(state, now - lastProgressAt >= STALL_MS)
    if (!isDownloading(state)) stop()
  }
  const refresh = async (restoring = false) => {
    // Modal construction runs before its root is attached to the document.
    if (!restoring && !panel.isConnected) { stop(); return }
    if (removing || pollingGeneration === generation) return
    const requestGeneration = generation
    pollingGeneration = requestGeneration
    try {
      const state = await updates.current()
      if (requestGeneration !== generation || !panel.isConnected) return
      if (state.state !== 'none') render(state)
      else clear()
    } catch (error) {
      if (requestGeneration !== generation || !panel.isConnected) return
      // Keep monitoring after a transient bridge failure rather than freezing the last snapshot.
      if (restoring) onEmpty()
      status.textContent = updateError(error, 'Could not read download status.')
    } finally {
      if (pollingGeneration === requestGeneration) pollingGeneration = null
    }
  }
  const monitor = () => {
    stop()
    timer = window.setInterval(() => { void refresh() }, 1000)
    void refresh()
  }
  const resume = () => {
    if (active && isDownloading(active)) monitor()
  }
  const restore = () => {
    void refresh(true).then(() => {
      if (active && isDownloading(active)) monitor()
    })
  }
  return { active: () => active, monitor, resume, restore }
}

function createApkDownloadAction(update: UpdateInfo, status: HTMLElement, monitor: () => void): HTMLButtonElement {
  const download = button('DOWNLOAD APK', 'download-update', () => {
    download.disabled = true
    status.textContent = 'Starting Android download…'
    if (!update.apkUrl) {
      status.textContent = 'The release has no verified Android APK.'
      download.disabled = false
      return
    }
    void updates.download({ url: update.apkUrl, version: update.version }).then(monitor).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not start download.')
      download.disabled = false
    })
  }, 'button button-primary')
  return download
}

export function appendAndroidUpdates(frame: ModalFrame, availableUpdate: UpdateInfo | null | undefined,
  release: Exclude<AndroidRelease, { readonly channel: 'play' }>): void {
  const channel = release.channel
  const build = installedBuild(release)
  const shell = createUpdateShell(build, 'Check GitHub Releases for a newer Android build.', channel === 'preview')
  const { status, panel } = shell
  const provider = () => new GitHubUpdateProvider(build.run, build.attempt, undefined, 'android', channel)
  const notes = createUpdateNotes(frame.overlay, build, version => provider().changesSince(version), () => session.resume())
  let latest = availableUpdate
  const session = createDownloadSession(panel, status, notes.setTarget, () => {
    if (latest) showAvailableUpdate(latest)
    else status.textContent = 'No saved download. Check for updates.'
  })
  const showAvailableUpdate = (update: UpdateInfo) => {
    latest = update
    if (session.active()) {
      status.textContent = `New release: ${update.version}. Remove the existing download before downloading another.`
      return
    }
    notes.setTarget(update.version)
    status.textContent = `New version available: ${update.version}`
    panel.replaceChildren(createApkDownloadAction(update, status, session.monitor), createBrowserAction(() => update.version, status))
  }
  const check = createUpdateCheck(status, () => provider().check(), showAvailableUpdate, () => {
    latest = null
    if (!session.active()) {
      panel.replaceChildren()
      notes.setTarget(null)
    }
  })
  appendUpdateShell(frame, shell, check, notes.control)
  // Keep a verified browser fallback reachable even if restoring native state fails.
  if (latest) {
    const version = latest.version
    notes.setTarget(version)
    panel.replaceChildren(createBrowserAction(() => version, status))
  }
  session.restore()
}
