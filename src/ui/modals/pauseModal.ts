import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

export function createPauseModal(actions: {
  readonly shopTrial?: boolean
  readonly cupTraining?: boolean
  readonly cupRestart?: { readonly remaining: number; readonly busy: boolean } | undefined
  readonly resume: () => void
  readonly restart: () => void
  readonly garage?: (() => void) | undefined
  readonly options: () => void
  readonly abandon: () => void
  readonly exportRace?: (() => void) | undefined
}): HTMLElement {
  if (actions.cupTraining) return createTrainingPause(actions)
  const frame = createModalFrame(
    actions.shopTrial ? 'Test drive paused' : 'Race paused',
    actions.shopTrial ? 'Try this look without affecting your progress.' : 'Controls stay hidden until you resume.',
    undefined,
    'pause-modal',
  )
  frame.body.classList.add('menu-buttons')
  const resume = button('RESUME', 'resume-race', actions.resume, 'button button-primary')
  const restart = button(actions.cupRestart ? `Retry round · ${actions.cupRestart.remaining} left` : 'RESTART RACE', 'restart-race', actions.restart, 'button')
  if (actions.shopTrial) {
    restart.textContent = 'RESTART TEST DRIVE'
    frame.body.append(resume, restart, button('RETURN TO GARAGE', 'abandon-race', actions.abandon, 'button'))
    return frame.overlay
  }
  if (actions.cupRestart) {
    resume.disabled = actions.cupRestart.busy
    restart.disabled = actions.cupRestart.busy || actions.cupRestart.remaining === 0
    const status = element('p', 'cup-format-note', actions.cupRestart.busy ? 'Requesting a new Cup session…' : 'Retries are shared across all rounds of this run.')
    status.setAttribute('role', 'status')
    frame.body.append(status)
  }
  frame.body.append(
    resume,
    restart,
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

function createTrainingPause(actions: Parameters<typeof createPauseModal>[0]): HTMLElement {
  const frame = createModalFrame('Training paused', 'No Cup attempts, records or rewards are affected.', undefined, 'pause-modal')
  frame.body.classList.add('menu-buttons')
  frame.body.append(
    button('RESUME', 'resume-race', actions.resume, 'button button-primary'),
    button('RESTART TRAINING', 'restart-race', actions.restart),
    button('BACK TO CUP', 'abandon-race', actions.abandon),
  )
  return frame.overlay
}
