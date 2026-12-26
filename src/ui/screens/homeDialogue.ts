import type { AppSnapshot } from '@/application/appState'
import type { createHomeDialogue } from '@/application/homeDialogue'
import type { HomeConversation } from '@/application/racerReply'
import { homeRacerId, menuRacerAvatar } from '@/presentation/racerArtwork'
import { dialogueFace } from '@/ui/components/dialogueFace'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { trackBalloon } from './driverBalloon'
import '@/styles/home-dialogue.css'

const PERCENT = 100

export function bindHomeDialogue(screen: HTMLElement, state: AppSnapshot, dialogue?: ReturnType<typeof createHomeDialogue>) {
  const image = screen.querySelector<HTMLImageElement>('.home-racer-avatar')
  const racer = menuRacerAvatar(state.quests)
  if (!dialogue || !image || image.hidden || !racer || state.overlay.type !== 'none') return dialogue?.leave()
  const life = new AbortController()
  void dialogue.open(homeRacerId(state.quests, racer.car)).then(chat => {
    if (!life.signal.aborted && chat && screen.isConnected) showHomeDialogue(screen, chat, image, life.signal)
  })
  return () => life.abort()
}

function replyChoices(chat: HomeConversation) {
  const replies = element('div', 'driver-answers')
  replies.setAttribute('role', 'group')
  replies.setAttribute('aria-label', 'Choose a reply')
  for (const { tone, text } of chat.exchange.choices) {
    const choice = createMenuAction('', `racer-say-${tone}`, () => chat.answer(tone))
    choice.dataset.tone = tone
    choice.setAttribute('aria-label', `${tone} · ${text}`)
    choice.append(dialogueFace(tone), element('span', '', text))
    replies.append(choice)
  }
  return replies
}

function balloonText(chat: HomeConversation) {
  const step = chat.step
  switch (step.kind) {
    case 'checking': return 'Checking device…'
    case 'offer': return 'Download once to get AI replies from every racer on this device.'
    case 'downloading': return step.progress === 1 ? 'Preparing chat…' : `Downloading · ${Math.round(step.progress * PERCENT)}%`
    case 'writing': return '...'
    case 'error': return step.message
    case 'end': return step.line
    default: return chat.exchange.opening
  }
}

function balloonContent(chat: HomeConversation) {
  const { kind } = chat.step
  const words = element('span', 'driver-words', balloonText(chat))
  if (kind === 'writing') {
    words.setAttribute('aria-label', 'Racer is typing')
    words.replaceChildren(...Array.from('...', dot => element('span', 'driver-dot', dot)))
  }
  return words
}

function modelAction(chat: HomeConversation) {
  const actions = element('div', 'driver-model-actions')
  const install = chat.step.kind === 'offer'
  const action = install
    ? createMenuAction('Download · 105 MB', 'racer-download', () => chat.download(), 'primary')
    : createMenuAction('Try again', 'racer-retry', () => chat.retry(), 'primary')
  actions.append(action)
  return actions
}

export function showHomeDialogue(screen: HTMLElement, chat: HomeConversation, image: HTMLImageElement, signal: AbortSignal) {
  const stage = element('div', 'home-conversation')
  const wrap = element('div', 'driver-speech')
  wrap.setAttribute('aria-live', 'polite')
  wrap.setAttribute('aria-atomic', 'true')
  let stop: (() => void) | undefined
  const dismiss = () => {
    stop?.()
    chat.dismiss()
    stage.remove()
    screen.querySelector<HTMLButtonElement>('.home-mode-panel:not([hidden]) .home-start')?.focus({ preventScroll: true })
  }
  const close = createMenuAction('×', 'racer-dismiss-chat', dismiss)
  close.classList.add('tf-menu-icon-action', 'driver-close')
  close.setAttribute('aria-label', 'Dismiss conversation')
  const balloon = createMenuAction('', 'racer-speech', () => {
    if (chat.step.kind === 'end') return dismiss()
    stop?.()
    wrap.removeAttribute('style')
    chat.expand()
  })
  balloon.classList.add('driver-balloon')
  const content = element('span', 'driver-line')
  balloon.append(content)
  wrap.append(balloon)
  stage.append(wrap, close)
  stage.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); dismiss() }
  })
  function draw() {
    const { kind } = chat.step
    content.replaceChildren(balloonContent(chat))
    if (kind === 'downloading' && stage.dataset.step === kind) return
    stage.dataset.step = kind
    balloon.disabled = kind !== 'greet' && kind !== 'end'
    if (!balloon.disabled) content.append(element('span', 'driver-next', kind === 'greet' ? 'Reply  ›' : 'Done  ›'))
    stage.querySelector('.driver-answers, .driver-model-actions')?.remove()
    if (kind === 'reply') stage.append(replyChoices(chat))
    if (kind === 'offer' || kind === 'error') stage.append(modelAction(chat))
    if (kind === 'greet') return
    focusReply(stage, balloon, close)
  }
  screen.append(stage)
  chat.observe(draw, signal)
  if (chat.step.kind === 'greet') stop = trackBalloon(screen, stage, image, signal)
}

function focusReply(stage: HTMLElement, balloon: HTMLButtonElement, close: HTMLButtonElement) {
  const action = stage.querySelector<HTMLButtonElement>('[data-tone], .driver-model-actions button')
  const target = action ?? (balloon.disabled ? close : balloon)
  target.focus({ preventScroll: true })
}
