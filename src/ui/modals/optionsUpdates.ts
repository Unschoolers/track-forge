import { GAME_NAME } from '@/domain/gameBrand'
import { registerPlugin } from '@capacitor/core'
import { androidRelease } from '@/infrastructure/updates/androidRelease'
import { discardFailedPendingReplySaves, retryPendingReplySaves } from '@/ui/components/savedChallengeReplyActions'
import { hasPendingUpdateWrites } from '@/application/updates/updatePersistenceGate'
import { GitHubUpdateProvider, type UpdateInfo } from '@/application/updates/updateProvider'
import { isSteamDesktop } from '@/infrastructure/updates/desktopDistribution'
import { isPortableWindows, downloadWindowsUpdate } from '@/infrastructure/updates/windowsPortableUpdate'
import { button, element, statusText } from '@/ui/dom'
import type { ModalFrame } from './modalFrame'
import type { OptionsNavigation } from './optionsContracts'
import { appendAndroidUpdates } from './optionsAndroidUpdates'
import { appendUpdateShell, createUpdateCheck, createUpdateNotes, createUpdateShell, installedBuild, updateError } from './optionsUpdateShared'

function appendPlayUpdate(frame: ModalFrame): void {
  const status = statusText('modal-subtitle', `Update ${GAME_NAME} in Google Play, then reopen the game.`)
  const open = button('OPEN GOOGLE PLAY', 'open-play-update', () => {
    if (hasPendingUpdateWrites()) { status.textContent = 'Saving your race result. Please wait before installing the update.'; return }
    open.disabled = true
    void registerPlugin<{ openPlayStore(): Promise<void> }>('TrackForgeApp').openPlayStore().catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not open Google Play.')
    }).finally(() => { open.disabled = false })
  }, 'button button-primary')
  frame.body.append(status, open)
}

function createWindowsDownloadAction(release: UpdateInfo, status: HTMLElement): HTMLButtonElement {
  const download = button('DOWNLOAD NEW EXE', 'download-windows-update', () => {
    if (hasPendingUpdateWrites()) { status.textContent = 'Saving your race result. Please wait before installing the update.'; return }
    download.disabled = true
    status.textContent = 'Opening the Windows browser for download…'
    void downloadWindowsUpdate(release.version).then(() => {
      status.textContent = `Download opened in your browser. Close ${GAME_NAME} before replacing its EXE.`
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not open the Windows browser.')
    }).finally(() => { download.disabled = false })
  }, 'button button-primary')
  return download
}

function appendWindowsUpdates(frame: ModalFrame, availableUpdate: UpdateInfo | null | undefined): void {
  const build = installedBuild()
  const provider = new GitHubUpdateProvider(build.run, build.attempt, undefined, 'windows')
  const shell = createUpdateShell(build, 'Check GitHub Releases for a newer Windows EXE.')
  const { status, panel } = shell
  status.setAttribute('role', 'status')
  const instructions = element('p', 'modal-subtitle',
    `Portable update: download the new EXE in your browser, close ${GAME_NAME}, then replace the old file. No installer is required; your saved tracks stay in your Windows profile.`)
  const notes = createUpdateNotes(frame.overlay, build, version => provider.changesSince(version))
  const showAvailableUpdate = (release: UpdateInfo) => {
    if (!release.exeUrl) {
      panel.replaceChildren()
      status.textContent = 'The release has no verified Windows EXE.'
      return
    }
    notes.setTarget(release.version)
    status.textContent = `New Windows version available: ${release.version}`
    panel.replaceChildren(createWindowsDownloadAction(release, status), instructions)
  }
  const check = createUpdateCheck(status, () => provider.check(), showAvailableUpdate, () => {
    panel.replaceChildren()
    notes.setTarget(null)
  })
  appendUpdateShell(frame, shell, check, notes.control)
  if (availableUpdate) showAvailableUpdate(availableUpdate)
}

/** A failed local draft may belong to an account that is signed out. Retrying
 * this save is device-local and never shares the draft or sends the reply. */
function appendPendingSaveRecovery(frame: ModalFrame): void {
  if (!hasPendingUpdateWrites()) return
  const status = statusText('modal-subtitle', 'A completed race result still needs to be saved on this device.')
  const retry = button('Retry saving pending result', 'retry-pending-result-save', () => {
    retry.disabled = discard.disabled = true
    void retryPendingReplySaves().then(() => {
      if (hasPendingUpdateWrites()) status.textContent = 'Still saving your race result. Please wait.'
      else { status.remove(); retry.remove(); discard.remove() }
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not save the pending result. Try again.')
    }).finally(() => { retry.disabled = discard.disabled = false })
  }, 'button')
  const discard = button('Discard unsaved changes', 'discard-pending-result', () => {
    if (!window.confirm('Discard unsaved changes on this device? Previously saved results will be kept.')) return
    retry.disabled = discard.disabled = true
    void discardFailedPendingReplySaves().then(() => {
      if (hasPendingUpdateWrites()) status.textContent = 'Still saving another result. Please wait.'
      else { status.remove(); retry.remove(); discard.remove() }
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not discard the pending result. Try again.')
    }).finally(() => { retry.disabled = discard.disabled = false })
  }, 'button')
  frame.body.append(status, retry, discard)
}

export function appendUpdateOptions(frame: ModalFrame, navigation: OptionsNavigation): boolean {
  appendPendingSaveRecovery(frame)
  if (navigation.requiredUpdate && navigation.availableUpdate?.store === 'play') {
    appendPlayUpdate(frame)
    return true
  }
  const release = androidRelease()
  // The static Play build guard also strips the APK installer UI from the bundle.
  if (import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL !== 'play' && release && release.channel !== 'play') {
    appendAndroidUpdates(frame, navigation.availableUpdate, release)
    return true
  }
  if (isSteamDesktop()) {
    frame.body.append(statusText('modal-subtitle', `Steam installs and updates ${GAME_NAME}. Manage updates in your Steam Library.`))
    return true
  }
  if (isPortableWindows()) {
    appendWindowsUpdates(frame, navigation.availableUpdate)
    return true
  }
  return false
}
