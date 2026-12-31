import type { AppOverlay } from '@/application/appState'

function isOpen(overlay: AppOverlay): boolean {
  return overlay.type !== 'none'
}

export function focusable(dialog: Element): HTMLElement[] {
  return [
    ...dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]):not([hidden]), input:not([disabled]):not([hidden]), textarea:not([disabled]):not([hidden]), select:not([disabled]):not([hidden]), summary:not([hidden]), [tabindex]:not([tabindex="-1"]):not([hidden])',
    ),
  ].filter(control => {
    if (control.closest('[hidden], [inert]')) return false
    // A closed disclosure exposes only its first summary, not its body or nested disclosures.
    for (let parent = control.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS' && !parent.hasAttribute('open') &&
          !parent.querySelector(':scope > summary')?.contains(control)) return false
    }
    return true
  })
}

// Notifications remain operable while a dialog is open; rewards retain their own focus boundary.
function dialogControls(dialog: HTMLElement, paint: Element | null): HTMLElement[] {
  if (paint) return focusable(paint)
  const toastStack = document.querySelector<HTMLElement>('.toast-stack')
  return [...focusable(dialog), ...(toastStack ? focusable(toastStack) : [])]
}

function automaticFocusTarget(control: HTMLElement): boolean {
  return !control.matches('input, textarea, select, [contenteditable]')
}

function focusDialog(dialog: HTMLElement, action: string | undefined): void {
  const safe = focusable(dialog).filter(automaticFocusTarget)
  const control = (action ? safe.find(item => item.dataset.action === action) : undefined) ?? safe[0]
  if (control) control.focus({ preventScroll: true })
  else {
    dialog.tabIndex = -1
    dialog.focus({ preventScroll: true })
  }
}

function changedQuestPeriod(previous: AppOverlay, next: AppOverlay, active: Element | null): boolean {
  return next.type === 'quests' && previous.type === 'quests' &&
    next.period !== previous.period && active instanceof HTMLElement &&
    Boolean(active.dataset.action?.startsWith('quest-period-'))
}

function changedCupView(previous: AppOverlay, next: AppOverlay): boolean {
  return next.type === 'cup' && previous.type === 'cup' && next.view !== previous.view
}

function changedCareerTab(previous: AppOverlay, next: AppOverlay): boolean {
  return previous.type === 'career' && next.type === 'career' && previous.tab !== next.tab
}

function cupReturnAction(previous: AppOverlay, next: AppOverlay): string | undefined {
  if (previous.type !== 'cup' || next.type !== 'cup' || next.view || previous.view === next.view) return undefined
  return `cup-select-${previous.view}`
}

export class DialogController {
  private previousOverlay: AppOverlay = { type: 'none' }
  private restoreAction: string | undefined
  private dialogAction: string | undefined
  private dialogScroll = 0
  private dialog: HTMLElement | null = null
  private close: (() => void) | undefined

  beforeRender(root: HTMLElement, next: AppOverlay): void {
    const active = document.activeElement
    this.dialogAction = undefined
    this.dialogScroll = 0
    if (!isOpen(this.previousOverlay) && isOpen(next)) {
      if (active instanceof HTMLElement && root.contains(active)) {
        this.restoreAction = active.dataset.action
      }
    }
    if (next.type === this.previousOverlay.type) {
      const dialog = root.querySelector<HTMLElement>('[role="dialog"], [data-navigation-screen]')
      const switchedQuestPeriod = changedQuestPeriod(this.previousOverlay, next, active)
      const switchedCupView = changedCupView(this.previousOverlay, next)
      const switchedCareerTab = changedCareerTab(this.previousOverlay, next)
      this.dialogScroll = switchedQuestPeriod || switchedCupView || switchedCareerTab ? 0 : dialog?.querySelector('.modal-body')?.scrollTop ?? 0
      if (active instanceof HTMLElement && dialog?.contains(active)) {
        this.dialogAction = active.dataset.action
      }
      this.dialogAction = cupReturnAction(this.previousOverlay, next) ?? this.dialogAction
    } else if (next.type === 'race-setup' && this.previousOverlay.type === 'options' &&
      this.previousOverlay.returnTo === 'race-setup') {
      this.dialogAction = 'setup-options'
    }
  }

  afterRender(
    root: HTMLElement,
    overlay: AppOverlay,
    close: () => void,
  ): void {
    this.close = close
    document.removeEventListener('keydown', this.onKeyDown)
    const dialog = root.querySelector<HTMLElement>('[role="dialog"], [data-navigation-screen]')
    this.dialog = dialog
    if (dialog) {
      document.addEventListener('keydown', this.onKeyDown)
      focusDialog(dialog, this.dialogAction)
      const body = dialog.querySelector<HTMLElement>('.modal-body')
      if (body) body.scrollTop = this.dialogScroll
    } else if (isOpen(this.previousOverlay) && !isOpen(overlay)) {
      if (this.restoreAction) {
        const control = root.querySelector<HTMLElement>(`[data-action="${this.restoreAction}"]`)
        if (control && automaticFocusTarget(control)) control.focus()
      }
      this.restoreAction = undefined
    }
    this.previousOverlay = overlay
  }

  destroy(): void {
    document.removeEventListener('keydown', this.onKeyDown)
    this.dialog = null
    this.close = undefined
    this.restoreAction = undefined
    this.previousOverlay = { type: 'none' }
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    const dialog = this.dialog
    if (!dialog?.isConnected || event.defaultPrevented) return
    const paint = document.querySelector<HTMLElement>('.paint-reward-reveal')
    if (paint && handleEscape(event, paint, () => rewardBackControl(document)?.click())) return
    if (handleEscape(event, dialog, this.close)) return
    if (event.key !== 'Tab' || dialog.matches('[data-navigation-screen]')) return
    this.cycleFocus(event, dialog, paint)
  }

  private cycleFocus(event: KeyboardEvent, dialog: HTMLElement, paint: Element | null): void {
    const controls = dialogControls(dialog, paint)
    if (controls.length === 0) return
    const first = controls[0]
    const last = controls.at(-1)
    if (document.activeElement === dialog) {
      event.preventDefault()
      if (event.shiftKey) last?.focus()
      else first?.focus()
      return
    }
    if (
      event.shiftKey &&
      document.activeElement === first &&
      last
    ) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first?.focus()
    }
  }
}

/** Use the on-screen action for both hardware Back and Escape, including disabled pending draws. */
export function rewardBackControl(root: ParentNode): HTMLButtonElement | null {
  return root.querySelector<HTMLButtonElement>('.paint-reward-reveal [data-action="dismiss-paint-reward"]') ??
    root.querySelector<HTMLButtonElement>('.racer-reward-modal [data-action="racer-reveal-skip"]:not([hidden]), .racer-reward-modal [data-action="racer-reveal-flip"]:not([hidden])') ??
    root.querySelector<HTMLButtonElement>('.results-splits-open [data-action="close-race-splits"], .result-sheet:not([hidden]) .result-sheet-back') ??
    root.querySelector<HTMLButtonElement>('.forge-pass .modal-back, [data-navigation-screen] .modal-back, .editing-touch-layout [data-action="cancel-touch-layout"], .binding-editor [data-action="cancel-bindings"], .release-notes-card [data-action="back-release-notes"]')
}

function handleEscape(event: KeyboardEvent, dialog: HTMLElement, close: (() => void) | undefined): boolean {
  if (event.key !== 'Escape') return false
  const resume = dialog.querySelector<HTMLButtonElement>('[data-action="resume-race"]')
  if (resume) {
    event.preventDefault()
    resume.click()
    return true
  }
  event.preventDefault()
  const back = rewardBackControl(dialog.closest('.modal-overlay') ?? dialog)
  if (back) back.click()
  else close?.()
  return true
}
