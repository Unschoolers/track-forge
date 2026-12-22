import { isNewerRelease, type UpdateInfo, type ReleaseNotes } from '@/application/updates/updateProvider'
import { button, createUiSurface, element } from '@/ui/dom'
import { createReleaseNotesButton, openReleaseNotesView } from './updateReleaseNotes'
import type { ModalFrame } from './modalFrame'

export function installedBuild(release?: { readonly run?: number; readonly attempt?: number }) {
  const run = release ? release.run ?? NaN : Number(import.meta.env.VITE_TRACKFORGE_BUILD_RUN)
  const attempt = release ? release.attempt ?? NaN : Number(import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT)
  const valid = Number.isSafeInteger(run) && run > 0 && Number.isSafeInteger(attempt) && attempt > 0
  return { run, attempt, valid }
}

export type InstalledBuild = ReturnType<typeof installedBuild>

export function createUpdateShell(build: InstalledBuild, message: string, preview = false) {
  const installed = element('p', 'modal-subtitle options-installed-build',
    build.valid ? `Installed build: ${build.run}.${build.attempt}${preview ? ' · Preview' : ''}` : 'Installed build: unavailable')
  const status = element('p', 'modal-subtitle', message)
  const panel = createUiSurface('section', 'setup-section options-download-panel', 'dense')
  return { installed, status, panel }
}

type UpdateShell = ReturnType<typeof createUpdateShell>

export function appendUpdateShell(frame: ModalFrame, shell: UpdateShell, check: HTMLButtonElement, notes: HTMLButtonElement): void {
  const actions = element('div', 'options-update-actions')
  actions.append(check, notes)
  frame.body.append(shell.installed, actions, shell.status, shell.panel)
}

export function createUpdateNotes(overlay: HTMLElement, build: InstalledBuild, load: (version: string) => Promise<ReleaseNotes>, onBack?: () => void) {
  let target: string | null = null
  const control = createReleaseNotesButton(() => {
    if (!target) return
    const version = target
    openReleaseNotesView(overlay, () => load(version), onBack)
  })
  control.hidden = true
  return {
    control,
    setTarget(version: string | null) {
      target = version && build.valid && isNewerRelease(version, build.run, build.attempt) ? version : null
      control.hidden = target === null
    },
  }
}

export function updateError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

export function createUpdateCheck(status: HTMLElement, checkRelease: () => Promise<UpdateInfo | null>, onAvailable: (update: UpdateInfo) => void, onCurrent: () => void): HTMLButtonElement {
  const check = button('CHECK FOR UPDATES', 'check-updates', () => {
    check.disabled = true
    status.textContent = 'Checking for updates…'
    void checkRelease().then(update => {
      if (update) onAvailable(update)
      else {
        status.textContent = 'You are running the latest GitHub release.'
        onCurrent()
      }
    }).catch((error: unknown) => {
      status.textContent = updateError(error, 'Could not check for updates.')
    }).finally(() => { check.disabled = false })
  }, 'button')
  return check
}
