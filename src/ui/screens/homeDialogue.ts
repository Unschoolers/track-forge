import type { AppSnapshot } from '@/application/appState'
import type { createHomeDialogue } from '@/application/homeDialogue'
import type { HomeConversation } from '@/application/racerReply'
import { homeRacerId, menuRacerAvatar } from '@/presentation/racerArtwork'
import { dialogueFace } from '@/ui/components/dialogueFace'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { trackBalloon } from './driverBalloon'
import '@/styles/home-dialogue.css'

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

function balloonContent(chat: HomeConversation) {
  const step = chat.step
  const text = step.kind === 'end' ? step.line : chat.exchange.opening
  const words = element('span', 'driver-words', chat.saveError ? 'Could not save your answer. Tap a choice to retry.' : text)
  if (step.kind === 'writing') {
    words.setAttribute('role', 'img')
    words.setAttribute('aria-label', 'Racer is thinking')
    words.replaceChildren(...Array.from('...', dot => {
      const mark = element('span', 'driver-dot', dot)
      mark.setAttribute('aria-hidden', 'true')
      return mark
    }))
  }
  return words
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
    stage.dataset.step = kind
    balloon.disabled = kind !== 'greet' && kind !== 'end'
    if (!balloon.disabled) content.append(element('span', 'driver-next', kind === 'greet' ? 'Reply  ›' : 'Done  ›'))
    stage.querySelector('.driver-answers')?.remove()
    if (kind === 'reply') stage.append(replyChoices(chat))
    if (kind === 'greet') return
    focusReply(stage, balloon, close)
  }
  screen.append(stage)
  chat.observe(draw, signal)
  if (chat.step.kind === 'greet') stop = trackBalloon(screen, stage, image, signal)
}

function focusReply(stage: HTMLElement, balloon: HTMLButtonElement, close: HTMLButtonElement) {
  const action = stage.querySelector<HTMLButtonElement>('[data-tone]')
  const target = action ?? (balloon.disabled ? close : balloon)
  target.focus({ preventScroll: true })
}
