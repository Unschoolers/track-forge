import { registerPlugin } from '@capacitor/core'
import { GitHubUpdateProvider, type UpdateInfo } from '@/application/updates/updateProvider'
import { button, element } from '@/ui/dom'
import type { ModalFrame } from './modalFrame'
import { appendUpdateShell, createUpdateCheck, createUpdateNotes, createUpdateShell, installedBuild, updateError } from './optionsUpdateShared'

type DownloadState = { downloadId: number; version: string; downloaded: number; total: number; state: 'pending' | 'downloading' | 'paused' | 'complete' | 'failed' }
const updates = registerPlugin<{ download(options: { url: string; version: string }): Promise<{ downloadId: number }>; progress(options: { downloadId: number }): Promise<DownloadState>; current(): Promise<DownloadState | { state: 'none' }>; cancel(): Promise<void>; install(): Promise<{ state: 'permission-required' | 'installer-opened' }> }>('TrackForgeUpdates')

function createDownloadView(panel: HTMLElement, status: HTMLElement, onRemoved: () => void) {
  const progress = document.createElement('progress')
  progress.setAttribute('aria-label', 'APK download progress')
  progress.max = 100
  const progressText = element('p', 'modal-subtitle', '')
  const install = button('INSTALL UPDATE', 'install-update', () => {
    install.disabled = true
    status.textContent = 'Preparing verified Android update…'
    void updates.install().then(result => {
      status.textContent = result.state === 'permission-required'
        ? 'Allow installs from Track Forge in Android Settings, then return and tap INSTALL UPDATE again.'
        : 'Android installer requested. Confirm installation in the Android prompt.'
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not open installer.')
    }).finally(() => { install.disabled = false })
  }, 'button button-primary')
  const cancel = button('REMOVE DOWNLOAD', 'cancel-update', () => {
    cancel.disabled = true
    void updates.cancel().then(onRemoved).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not remove download.')
    }).finally(() => { cancel.disabled = false })
  }, 'button')
  const render = (state: DownloadState) => {
    const { downloaded, total } = state
    if (total > 0) {
      const percent = Math.min(100, Math.round(downloaded * 100 / total))
      progress.value = percent
      progressText.textContent = `${percent}% · ${(downloaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`
    } else {
      progress.removeAttribute('value')
      progressText.textContent = `${(downloaded / 1048576).toFixed(1)} MB downloaded`
    }
    status.textContent = `Update ${state.version}: ${state.state}`
    const controls = [progress, progressText, ...(state.state === 'complete' ? [install] : []), cancel]
    // Polling changes values, not the identity of the optical controls.
    if (panel.children.length !== controls.length ||
        controls.some((control, index) => panel.children[index] !== control)) panel.replaceChildren(...controls)
    if (state.state === 'complete') {
      progress.value = 100
      progressText.textContent = 'Download complete. Ready to install.'
    } else if (state.state === 'failed') progressText.textContent = 'Download failed. Remove it to retry.'
  }
  return { render }
}

function isDownloading(state: DownloadState): boolean {
  return state.state !== 'complete' && state.state !== 'failed'
}

function createDownloadSession(panel: HTMLElement, status: HTMLElement, setNotesTarget: (version: string) => void) {
  let active: DownloadState | null = null
  let timer: number | undefined
  let polling = false
  const stop = () => {
    if (timer !== undefined) window.clearInterval(timer)
    timer = undefined
  }
  const view = createDownloadView(panel, status, () => {
    stop()
    active = null
    panel.replaceChildren()
    status.textContent = 'Download removed.'
  })
  const render = (state: DownloadState) => {
    if (!panel.isConnected) { stop(); return }
    active = state
    setNotesTarget(state.version)
    view.render(state)
    if (!isDownloading(state)) stop()
  }
  const refresh = async () => {
    if (!panel.isConnected) { stop(); return }
    if (polling) return
    polling = true
    try {
      const state = await updates.current()
      if (state.state !== 'none') render(state)
      else { active = null; stop(); panel.replaceChildren() }
    } catch (error) {
      stop()
      status.textContent = updateError(error, 'Could not read download status.')
    } finally { polling = false }
  }
  const monitor = () => {
    stop()
    void refresh()
    timer = window.setInterval(() => { void refresh() }, 1000)
  }
  const resume = () => {
    if (active && isDownloading(active)) monitor()
  }
  const restore = (onEmpty: () => void) => {
    void updates.current().then(state => {
      if (state.state !== 'none') {
        render(state)
        if (isDownloading(state)) monitor()
      } else onEmpty()
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not restore download.')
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

export function appendAndroidUpdates(frame: ModalFrame, availableUpdate: UpdateInfo | null | undefined): void {
  const channel = import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL === 'preview' ? 'preview' : 'production'
  const build = installedBuild()
  const shell = createUpdateShell(build, 'Check GitHub Releases for a newer Android build.', channel === 'preview')
  const { status, panel } = shell
  const provider = () => new GitHubUpdateProvider(build.run, build.attempt, undefined, 'android', channel)
  const notes = createUpdateNotes(frame.overlay, build, version => provider().changesSince(version), () => session.resume())
  const session = createDownloadSession(panel, status, notes.setTarget)
  const showAvailableUpdate = (update: UpdateInfo) => {
    if (session.active()) {
      status.textContent = `New release: ${update.version}. Remove the existing download before downloading another.`
      return
    }
    notes.setTarget(update.version)
    status.textContent = `New version available: ${update.version}`
    panel.replaceChildren(createApkDownloadAction(update, status, session.monitor))
  }
  const check = createUpdateCheck(status, () => provider().check(), showAvailableUpdate, () => {
    if (!session.active()) {
      panel.replaceChildren()
      notes.setTarget(null)
    }
  })
  appendUpdateShell(frame, shell, check, notes.control)
  session.restore(() => { if (availableUpdate) showAvailableUpdate(availableUpdate) })
}
