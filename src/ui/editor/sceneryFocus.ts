const sceneryDock = '.scenery-brush, .scenery-control, .scenery-copy'

/** Keep the tab stop when editor chrome is rebuilt after a scenery edit. */
export function captureSceneryFocus(root: HTMLElement): string | undefined {
  const control = root.ownerDocument.activeElement
  if (!(control instanceof HTMLElement) || !root.contains(control) ||
      !control.matches(':focus-visible') || !control.closest(sceneryDock)) return undefined
  return control.dataset.action
}

export function restoreSceneryFocus(screen: HTMLElement, action: string | undefined): void {
  if (!action) return
  const dock = screen.querySelector(sceneryDock)
  if (!dock) return
  const controls = [...dock.querySelectorAll<HTMLElement>('[data-action]:not(:disabled, [hidden])')]
  const replacement = controls.find(control => control.dataset.action === action)
  const exit = action === 'close-scenery-control' || action === 'scenery-copy-done'
  const target = replacement ?? (exit
    ? dock.querySelector<HTMLElement>('[data-scenery-kind][aria-pressed="true"]')
    : dock.querySelector<HTMLElement>('[data-action="scenery-copy-done"]'))
  target?.focus({ preventScroll: true })
}
