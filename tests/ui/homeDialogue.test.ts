// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HomeConversation, RACER_REPLY_DELAY_MS } from '@/application/racerReply'
import { composeExchange } from '@/domain/dialogue/conversation'
import { TONES } from '@/domain/dialogue/story'
import { showHomeDialogue } from '@/ui/screens/homeDialogue'
import { requireFixture } from '../fixtures/requireFixture'

beforeEach(() => { vi.useFakeTimers() })

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function mount() {
  const finish = vi.fn(() => true)
  const exchange = composeExchange({ voice: 'bold', topic: 'racing' }, [], () => 0)
  const chat = new HomeConversation(exchange, finish, () => true)
  const screen = document.createElement('section')
  const image = document.createElement('img')
  const panel = document.createElement('div')
  panel.className = 'home-mode-panel'
  const start = document.createElement('button')
  start.className = 'home-start'
  panel.append(start)
  screen.append(panel)
  document.body.append(screen)
  const life = new AbortController()
  showHomeDialogue(screen, chat, image, life.signal)
  const action = (name: string) => requireFixture(screen.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
  const click = (name: string) => action(name).click()
  const stage = requireFixture(screen.querySelector<HTMLElement>('.home-conversation'))
  return { screen, stage, chat, action, click, finish, start, life }
}

it.each(TONES)('shows the authored %s reaction after a player choice', tone => {
  const { stage, chat, action, click, finish, start } = mount()
  const balloon = action('racer-speech')
  const glass = document.createElement('lg-panel')
  balloon.prepend(glass)
  expect(stage.dataset.step).toBe('greet')
  expect(stage.textContent).toContain(chat.exchange.opening)
  expect(balloon.textContent).toContain('Reply')
  click('racer-speech')
  expect(stage.dataset.step).toBe('reply')
  expect(stage.querySelectorAll('[data-tone]')).toHaveLength(4)
  expect(balloon.disabled).toBe(true)
  expect(document.activeElement).toBe(action('racer-say-optimistic'))

  const choice = requireFixture(chat.exchange.choices.find(item => item.tone === tone))
  expect(action(`racer-say-${tone}`).getAttribute('aria-label')).toBe(`${tone} · ${choice.text}`)
  click(`racer-say-${tone}`)
  expect(stage.dataset.step).toBe('writing')
  expect(stage.querySelector('[aria-label="Racer is thinking"]')?.textContent).toBe('...')
  expect(stage.querySelectorAll('.driver-dot')).toHaveLength(3)
  expect(stage.querySelector('[data-tone]')).toBeNull()
  expect(balloon.disabled).toBe(true)
  expect(finish).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(action('racer-dismiss-chat'))
  vi.advanceTimersByTime(RACER_REPLY_DELAY_MS - 1)
  expect(finish).not.toHaveBeenCalled()
  expect(stage.dataset.step).toBe('writing')
  vi.advanceTimersByTime(1)
  expect(stage.dataset.step).toBe('end')
  expect(stage.querySelector('.driver-dot')).toBeNull()
  expect(stage.querySelector('.driver-words')?.textContent).toBe(choice.reaction)
  expect(stage.querySelector('[data-tone]')).toBeNull()
  expect(balloon.disabled).toBe(false)
  expect(balloon.textContent).toContain('Done')
  expect(finish).toHaveBeenCalledExactlyOnceWith(tone)
  expect(glass.isConnected).toBe(true)
  expect(document.activeElement).toBe(balloon)
  click('racer-speech')
  expect(stage.isConnected).toBe(false)
  expect(document.activeElement).toBe(start)
})

it('dismisses on Escape before a choice and restores focus without recording a tone', () => {
  const { stage, action, click, finish, start } = mount()
  click('racer-speech')
  action('racer-dismiss-chat').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(finish.mock.calls).toEqual([[]])
  expect(stage.isConnected).toBe(false)
  expect(document.activeElement).toBe(start)
})

it('dismisses through the accessible close action before a choice', () => {
  const { stage, action, click, finish, start } = mount()
  click('racer-speech')
  expect(action('racer-dismiss-chat').getAttribute('aria-label')).toBe('Dismiss conversation')
  click('racer-dismiss-chat')
  expect(finish.mock.calls).toEqual([[]])
  expect(stage.isConnected).toBe(false)
  expect(document.activeElement).toBe(start)
})

it('dismisses during the thinking pause without recording the selected tone', () => {
  const { stage, action, click, finish, start } = mount()
  click('racer-speech')
  click('racer-say-sarcastic')
  expect(stage.dataset.step).toBe('writing')
  action('racer-dismiss-chat').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  vi.advanceTimersByTime(RACER_REPLY_DELAY_MS)
  expect(finish.mock.calls).toEqual([[]])
  expect(stage.isConnected).toBe(false)
  expect(document.activeElement).toBe(start)
})

it('cancels a pending reaction when leaving Home', () => {
  const { stage, chat, click, finish } = mount()
  click('racer-speech')
  click('racer-say-optimistic')
  chat.stop()
  vi.advanceTimersByTime(RACER_REPLY_DELAY_MS)
  expect(finish).not.toHaveBeenCalled()
  expect(stage.dataset.step).toBe('writing')
})

it('stops updating the view when its screen lifecycle ends', () => {
  const { stage, chat, life } = mount()
  life.abort()
  chat.expand()
  expect(stage.dataset.step).toBe('greet')
  expect(stage.querySelector('[data-tone]')).toBeNull()
})

it('keeps all choices available when the local save fails and reveals only after a successful retry', () => {
  const { stage, chat, click, finish } = mount()
  finish.mockReturnValueOnce(false)
  click('racer-speech')
  click('racer-say-optimistic')
  vi.advanceTimersByTime(RACER_REPLY_DELAY_MS)
  expect(stage.dataset.step).toBe('reply')
  expect(stage.querySelector('.driver-words')?.textContent).toContain('Tap a choice to retry')
  expect(stage.querySelectorAll('[data-tone]')).toHaveLength(4)
  expect(chat.ending).toBeUndefined()
  click('racer-say-optimistic')
  vi.advanceTimersByTime(RACER_REPLY_DELAY_MS)
  expect(stage.dataset.step).toBe('end')
  expect(chat.ending).toBeTruthy()
})
