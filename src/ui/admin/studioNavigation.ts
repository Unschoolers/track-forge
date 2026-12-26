import { button, createUiSurface } from '@/ui/dom'

export function createStudioNavigation(views: readonly HTMLElement[], labels: readonly string[], initial: number,
  studio: 'cup' | 'season' | 'notifications' | 'operations', selected?: (index: number) => void) {
  const nav = createUiSurface('div', `admin-category admin-sections admin-${studio}-navigation`)
  nav.setAttribute('role', 'group')
  nav.setAttribute('aria-label', { cup: 'Cup Studio', season: 'Season Studio', notifications: 'Notifications', operations: 'Operations' }[studio])
  const controls = labels.map((label, index) => button(label, `admin-${studio}-view-${index}`, () => {
    if (views[index]?.hidden) {
      show(index)
      selected?.(index)
    }
  }, 'tf-menu-action'))
  function show(index: number) {
    for (const [position, view] of views.entries()) view.hidden = index !== position
    for (const [position, control] of controls.entries()) control.setAttribute('aria-pressed', String(index === position))
  }
  nav.append(...controls)
  show(initial)
  return { element: nav, show }
}
