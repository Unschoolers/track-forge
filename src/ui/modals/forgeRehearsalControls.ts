import { FORGE_PASS } from '@/domain/progression/forgePass'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export interface ForgeRehearsalControls {
  readonly active: boolean
  readonly expiresAt?: number | undefined
  readonly start?: (() => Promise<void>) | undefined
  readonly advance?: (() => Promise<void>) | undefined
  readonly close?: (() => Promise<void>) | undefined
}

/** Server actions refresh the pass from the returned account. Errors leave the
 * controls available for retry without changing the displayed rewards. */
export function createForgeRehearsalControls(props: ForgeRehearsalControls, level: number): HTMLElement {
  const panel = createUiSurface('section', 'forge-rehearsal')
  panel.setAttribute('aria-label', 'Season rehearsal')
  const expiry = new Date(props.expiresAt ?? FORGE_PASS.startsAt).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC',
  })
  panel.append(element('strong', '', props.active ? 'Rehearsal active' : 'Owner season rehearsal'),
    element('p', '', `Rehearsal progress and rewards reset at launch (${expiry} UTC). Live ownership stays unchanged.`))
  const actions = element('div', 'forge-rehearsal-actions')
  const status = element('p', 'forge-rehearsal-status')
  status.setAttribute('role', 'alert')
  let busy = false
  const buttons: HTMLButtonElement[] = []
  function add(label: string, id: string, action: (() => Promise<void>) | undefined, disabled = false) {
    if (!action) return
    const control = createMenuAction(label, id, () => {
      if (busy || disabled) return
      void execute(action)
    }, id === 'start-season-rehearsal' || id === 'advance-season-rehearsal' ? 'primary' : 'secondary')
    control.disabled = disabled
    buttons.push(control)
    actions.append(control)
  }
  async function execute(action: () => Promise<void>) {
    busy = true
    panel.setAttribute('aria-busy', 'true')
    status.textContent = ''
    for (const control of buttons) control.disabled = true
    try { await action() }
    catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not update the rehearsal. Try again.' }
    finally {
      busy = false
      panel.removeAttribute('aria-busy')
      for (const control of buttons) control.disabled = control.dataset.action === 'advance-season-rehearsal' && level >= FORGE_PASS.levels
    }
  }
  if (props.active) {
    add('Advance one level', 'advance-season-rehearsal', props.advance, level >= FORGE_PASS.levels)
    add('Close and reset', 'close-season-rehearsal', props.close)
  } else add('Start rehearsal', 'start-season-rehearsal', props.start)
  panel.append(actions, status)
  return panel
}
