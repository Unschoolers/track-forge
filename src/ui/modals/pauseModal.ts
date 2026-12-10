import { button } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

export function createPauseModal(actions: {
  readonly resume: () => void
  readonly restart: () => void
  readonly garage?: (() => void) | undefined
  readonly options: () => void
  readonly abandon: () => void
  readonly exportRace?: (() => void) | undefined
}): HTMLElement {
  const frame = createModalFrame(
    'Race paused',
    'Controls stay hidden until you resume.',
    undefined,
    'pause-modal',
  )
  frame.body.classList.add('menu-buttons')
  frame.body.append(
    button(
      'RESUME',
      'resume-race',
      actions.resume,
      'button button-primary',
    ),
    button('RESTART RACE', 'restart-race', actions.restart, 'button'),
    ...(actions.garage ? [button('RETURN TO GARAGE', 'pause-garage', actions.garage, 'button')] : []),
    button('OPTIONS', 'race-options', actions.options, 'button'),
    ...(actions.exportRace ? [button('EXPORT DIAGNOSTICS', 'export-race-diagnostics', actions.exportRace, 'button')] : []),
    button(
      'ABANDON RACE',
      'abandon-race',
      actions.abandon,
      'button button-danger',
    ),
  )
  return frame.overlay
}
