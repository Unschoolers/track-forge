import { createRacerPortrait } from './racerPortrait'
import type { InboxEvent } from '@/domain/progression/inbox'
import { button, createUiSurface, element } from '@/ui/dom'
import { formatRaceTime } from '@/ui/format'
import { createRaceReaction } from './raceReaction'

type ChallengeEvent = Extract<InboxEvent, { kind: 'track-challenge' }>
type RevealActions = { race?: () => void }

const ENVELOPE_OPEN_MS = 500
const REACTION_REVEAL_MS = 1650
const REACTION_SETTLE_MS = 380

function createReactionFrame(id: NonNullable<ChallengeEvent['reaction']>): HTMLElement {
  const frame = createUiSurface('div', 'inbox-challenge-reaction', 'artwork')
  frame.append(createRaceReaction(id))
  return frame
}

function createChallengeScore(event: ChallengeEvent): HTMLElement {
  const score = createUiSurface('div', 'inbox-challenge-score', 'dense')
  const previous = event.previousTargetTime
  const time = element('p', 'inbox-challenge-time')
  time.append(element('span', 'inbox-score-label', 'Target'), element('strong', undefined, formatRaceTime(event.targetTime)))
  if (previous !== undefined) {
    score.dataset.reply = 'true'
    const margin = Math.round((previous - event.targetTime) * 1000) / 1000
    const gap = element('p', 'inbox-challenge-gap')
    gap.append(element('strong', undefined, margin.toFixed(3)), element('span', undefined, 's'))
    const comparison = element('div', 'inbox-challenge-comparison')
    const old = element('p', 'inbox-challenge-time')
    old.append(element('span', 'inbox-score-label', 'Your time'), element('strong', undefined, formatRaceTime(previous)))
    comparison.append(old, time)
    score.append(gap, element('h3', 'inbox-challenge-track', event.trackName), comparison)
  } else {
    score.append(time, element('h3', 'inbox-challenge-track', event.trackName))
  }
  return score
}

function settleReaction(frame: HTMLElement, previous: DOMRect): void {
  const next = frame.getBoundingClientRect()
  if (!next.width || !previous.width || typeof frame.animate !== 'function') return
  const dx = previous.x + previous.width / 2 - next.x - next.width / 2
  const dy = previous.y + previous.height / 2 - next.y - next.height / 2
  frame.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${previous.width / next.width})` },
    { transform: 'none' },
  ], { duration: REACTION_SETTLE_MS, easing: 'cubic-bezier(.22,.75,.25,1)' })
}

function countMargin(panel: HTMLElement, signal: AbortSignal): void {
  const number = panel.querySelector<HTMLElement>('.inbox-challenge-gap strong')
  if (!number || !panel.isConnected || typeof requestAnimationFrame !== 'function') return
  const final = Number(number.textContent)
  const start = performance.now() + 170
  function tick(now: number) {
    if (signal.aborted || !number?.isConnected) return
    const fraction = Math.min(1, Math.max(0, (now - start) / 560))
    number.textContent = (final * (1 - (1 - fraction) ** 3)).toFixed(3)
    if (fraction < 1) requestAnimationFrame(tick)
  }
  tick(performance.now())
}

export function createInboxChallengeReveal(event: ChallengeEvent, actions: RevealActions, signal: AbortSignal) {
  const root = createUiSurface('section', 'inbox-challenge-reveal', 'dense')
  const stage = createUiSurface('div', 'inbox-challenge-stage', 'artwork')
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let reactionFrame: HTMLElement | undefined
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

  function dispose() {
    disposed = true
    clearTimeout(timer)
    signal.removeEventListener('abort', dispose)
  }

  function details(animate = false) {
    if (disposed || root.dataset.phase === 'details') return
    clearTimeout(timer)
    const previous = animate && !reducedMotion ? reactionFrame?.getBoundingClientRect() : undefined
    root.dataset.phase = 'details'
    const restoreFocus = document.activeElement === skip
    const panel = createUiSurface('div', 'inbox-challenge-details', 'dense')
    const heading = element('h2', 'inbox-challenge-sender', event.previousTargetTime === undefined
      ? `${event.sender} challenged you!` : `${event.sender} beat you by`)
    heading.tabIndex = -1
    const hero = createUiSurface('div', 'inbox-challenge-hero', 'dense')
    const identity = element('span', 'inbox-racer-identity')
    identity.append(createRacerPortrait(event.sender, event.senderStarterAvatar ?? event.senderAvatar))
    if (event.reaction) {
      reactionFrame ??= createReactionFrame(event.reaction)
      identity.append(reactionFrame)
    }
    hero.append(identity, heading, createChallengeScore(event))
    panel.append(hero)
    const controls = createUiSurface('div', 'inbox-challenge-actions', 'dense')
    if (actions.race) controls.append(button(event.previousTargetTime === undefined ? 'Race challenge' : 'GET REVENGE', 'inbox-challenge-race', actions.race, 'button button-primary'))
    if (actions.race) panel.append(controls)
    root.replaceChildren(panel)
    if (previous && reactionFrame) {
      panel.dataset.settling = 'true'
      settleReaction(reactionFrame, previous)
      countMargin(panel, signal)
    }
    if (restoreFocus) heading.focus()
  }

  function reaction() {
    if (disposed || root.dataset.phase !== 'opening') return
    if (!event.reaction) { details(); return }
    root.dataset.phase = 'reaction'
    reactionFrame = createReactionFrame(event.reaction)
    stage.replaceChildren(reactionFrame)
    timer = setTimeout(() => details(true), REACTION_REVEAL_MS)
  }

  root.dataset.phase = 'opening'
  root.dataset.reducedMotion = String(reducedMotion)
  const envelope = createUiSurface('div', 'inbox-challenge-envelope', 'artwork')
  envelope.setAttribute('aria-hidden', 'true')
  envelope.append(element('span', 'inbox-challenge-letter'), element('span', 'inbox-challenge-flap'))
  stage.append(envelope)
  const skip = button('Skip animation', 'inbox-challenge-skip', () => details())
  root.append(stage, skip)
  if (signal.aborted) dispose()
  else {
    signal.addEventListener('abort', dispose, { once: true })
    timer = setTimeout(reaction, ENVELOPE_OPEN_MS)
  }
  return { element: root, dispose }
}
