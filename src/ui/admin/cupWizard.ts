import { button, element } from '@/ui/dom'

interface WizardStep { readonly title: string; readonly description: string; readonly content: readonly HTMLElement[]; readonly validate?: () => string | undefined }

export function createCupWizard(steps: readonly WizardStep[]) {
  const root = element('div', 'admin-cup-wizard')
  const progress = element('p', 'admin-kicker')
  const heading = element('h3', 'admin-cup-wizard-heading')
  heading.tabIndex = -1
  const description = element('p', 'admin-muted')
  const error = element('p', 'admin-status')
  error.setAttribute('role', 'alert')
  let index = 0
  let busy = false
  const panels = steps.map(step => {
    const panel = element('div', 'admin-cup-wizard-step')
    panel.append(...step.content)
    return panel
  })
  const back = button('Back', 'admin-cup-back', () => show(index - 1), 'tf-menu-action')
  const next = button('Continue', 'admin-cup-next', () => {
    const problem = steps[index]?.validate?.()
    if (problem) { error.textContent = problem; return }
    show(index + 1)
  }, 'tf-menu-action tf-menu-action--primary')
  const navigation = element('div', 'admin-actions admin-cup-wizard-navigation')
  navigation.append(back, next)
  function syncControls() {
    back.disabled = busy
    next.disabled = busy
    back.hidden = index === 0
    next.hidden = index === steps.length - 1
  }
  function show(target: number, focus = true) {
    if (busy || target < 0 || target >= steps.length) return
    const step = steps[target]
    if (!step) return
    index = target
    progress.textContent = `STEP ${index + 1} OF ${steps.length}`
    heading.textContent = step.title
    description.textContent = step.description
    error.textContent = ''
    for (const [position, panel] of panels.entries()) panel.hidden = position !== index
    syncControls()
    if (focus) heading.focus()
  }
  root.append(progress, heading, description, ...panels, error, navigation)
  show(0, false)
  return { root, show, setBusy(value: boolean) { busy = value; syncControls() } }
}
