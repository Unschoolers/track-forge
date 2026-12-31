import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

export function createPauseModal(actions: {
  readonly arcade?: boolean
  readonly shopTrial?: boolean
  readonly editorTestDrive?: boolean
  readonly drift?: boolean
  readonly sectorPractice?: boolean
  readonly cupTraining?: boolean
  readonly cupRestart?: { readonly remaining: number; readonly busy: boolean } | undefined
  readonly resume: () => void
  readonly restart: () => void
  readonly garage?: (() => void) | undefined
  readonly options: () => void
  readonly abandon: () => void
  readonly exportRace?: (() => void) | undefined
}): HTMLElement {
  if (actions.drift) return createDriftPause(actions)
  if (actions.arcade) return createArcadePause(actions)
  if (actions.cupTraining || actions.sectorPractice) return createTrainingPause(actions)
  return createDrivePause(actions)
}

function createDriftPause(actions: Parameters<typeof createPauseModal>[0]): HTMLElement {
  const frame = createModalFrame('Drift paused', 'The clock is stopped.', undefined, 'pause-modal')
  frame.body.classList.add('menu-buttons')
  frame.body.append(
    button('RESUME', 'resume-race', actions.resume, 'button button-primary'),
    button('RESTART RUN', 'restart-race', actions.restart, 'button'),
    button('BACK TO COURSE', 'abandon-race', actions.abandon, 'button'),
  )
  return frame.overlay
}

function createDrivePause(actions: Parameters<typeof createPauseModal>[0]): HTMLElement {
  const trial = actions.editorTestDrive || actions.shopTrial
  const frame = createModalFrame(
    trial ? 'Test drive paused' : 'Race paused',
    pauseDescription(actions),
    undefined,
    'pause-modal',
  )
  frame.body.classList.add('menu-buttons')
  const resume = button('RESUME', 'resume-race', actions.resume, 'button button-primary')
  const restart = button(restartLabel(actions.cupRestart), 'restart-race', actions.restart, 'button')
  if (trial) {
    restart.textContent = 'RESTART TEST DRIVE'
    frame.body.append(resume, restart, button(actions.editorTestDrive ? 'BACK TO EDITOR' : 'RETURN TO GARAGE', 'abandon-race', actions.abandon, 'button'))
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

function restartLabel(cup: Parameters<typeof createPauseModal>[0]['cupRestart']): string {
  return cup ? `Retry round · ${cup.remaining} left` : 'RESTART RACE'
}

function pauseDescription(actions: Parameters<typeof createPauseModal>[0]): string {
  if (actions.editorTestDrive) return 'Return to your draft to keep building.'
  return actions.shopTrial ? 'Try this look without affecting your progress.' : 'Controls stay hidden until you resume.'
}

function createTrainingPause(actions: Parameters<typeof createPauseModal>[0]): HTMLElement {
  const sector = actions.sectorPractice
  const frame = createModalFrame(sector ? 'Practice paused' : 'Training paused', 'No Cup attempts, records or rewards are affected.', undefined, 'pause-modal')
  frame.body.classList.add('menu-buttons')
  frame.body.append(
    button('RESUME', 'resume-race', actions.resume, 'button button-primary'),
    button(sector ? 'RETRY SECTOR' : 'RESTART TRAINING', 'restart-race', actions.restart),
    button(sector ? 'HOME' : 'BACK TO CUP', 'abandon-race', actions.abandon),
  )
  return frame.overlay
}

function createArcadePause(actions: Parameters<typeof createPauseModal>[0]): HTMLElement {
  const frame = createModalFrame('Arcade paused', 'The clock is stopped.', undefined, 'pause-modal')
  frame.body.classList.add('menu-buttons')
  frame.body.append(
    button('RESUME', 'resume-race', actions.resume, 'button button-primary'),
    button('RESTART', 'restart-race', actions.restart),
    button('BACK TO ARCADE', 'abandon-race', actions.abandon),
  )
  return frame.overlay
}
