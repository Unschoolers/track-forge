import type { InboxEvent } from '@/domain/progression/inbox'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createRaceReaction } from './raceReaction'

type ChallengeEvent = Extract<InboxEvent, { kind: 'track-challenge' }>
type RevealActions = { race?: () => void; back: () => void }

const ENVELOPE_OPEN_MS = 350
const REACTION_REVEAL_MS = 1650

export function createInboxChallengeReveal(event: ChallengeEvent, actions: RevealActions, signal: AbortSignal) {
  const root = createUiSurface('section', 'inbox-challenge-reveal', 'dense')
  const stage = createUiSurface('div', 'inbox-challenge-stage', 'artwork')
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  function dispose() {
    disposed = true
    clearTimeout(timer)
    signal.removeEventListener('abort', dispose)
  }

  function details() {
    if (disposed || root.dataset.phase === 'details') return
    clearTimeout(timer)
    root.dataset.phase = 'details'
    const restoreFocus = document.activeElement === skip
    const panel = createUiSurface('div', 'inbox-challenge-details', 'dense')
    const heading = element('h2', 'inbox-challenge-sender', `${event.sender} challenged you!`)
    heading.tabIndex = -1
    panel.append(
      heading,
      element('p', undefined, 'Try to beat my score!'),
      element('h3', 'inbox-challenge-track', event.trackName),
      element('p', 'inbox-challenge-time', `Target ${formatRaceTime(event.targetTime)}`),
    )
    const controls = createUiSurface('div', 'inbox-challenge-actions', 'dense')
    if (actions.race) controls.append(button('Race challenge', 'inbox-challenge-race', actions.race, 'button button-primary'))
    controls.append(button('Back', 'inbox-challenge-back', actions.back))
    panel.append(controls)
    root.replaceChildren(panel)
    if (restoreFocus) heading.focus()
  }

  function reaction() {
    if (disposed || root.dataset.phase !== 'opening') return
    if (!event.reaction) { details(); return }
    root.dataset.phase = 'reaction'
    const frame = createUiSurface('div', 'inbox-challenge-reaction', 'artwork')
    const icon = createRaceReaction(event.reaction)
    if (reducedMotion) icon.style.animation = 'none'
    frame.append(icon)
    stage.replaceChildren(frame)
    timer = setTimeout(details, REACTION_REVEAL_MS)
  }

  root.dataset.phase = 'opening'
  root.dataset.reducedMotion = String(reducedMotion)
  const envelope = createUiSurface('div', 'inbox-challenge-envelope', 'artwork')
  envelope.setAttribute('aria-hidden', 'true')
  envelope.append(element('span', 'inbox-challenge-flap'))
  stage.append(envelope)
  const skip = button('Skip animation', 'inbox-challenge-skip', details)
  root.append(stage, skip)
  if (signal.aborted) dispose()
  else {
    signal.addEventListener('abort', dispose, { once: true })
    timer = setTimeout(reaction, ENVELOPE_OPEN_MS)
  }
  return { element: root, dispose }
}
