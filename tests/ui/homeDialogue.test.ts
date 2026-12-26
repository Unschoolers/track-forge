// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { HomeConversation, type RacerModel, type ReplyWriter } from '@/application/racerReply'
import { composeExchange } from '@/domain/dialogue/conversation'
import { showHomeDialogue } from '@/ui/screens/homeDialogue'
import { requireFixture } from '../fixtures/requireFixture'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function mount(model: RacerModel) {
  const finish = vi.fn()
  const exchange = composeExchange({ voice: 'bold', topic: 'racing' }, [], () => 0)
  const chat = new HomeConversation(exchange, 'red', model, finish, { memory: () => '', current: () => true })
  const screen = document.createElement('section')
  const image = document.createElement('img')
  document.body.append(screen)
  const life = new AbortController()
  showHomeDialogue(screen, chat, image, life.signal)
  const click = (action: string) => requireFixture(screen.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  click('racer-speech')
  expect(screen.querySelectorAll('[data-tone]')).toHaveLength(4)
  click('racer-say-sarcastic')
  return { screen, chat, click, finish }
}

it('requests a one-time download only after consent and shows dots only during actual inference', async () => {
  let release: (text: string) => void = () => { throw new Error('Not writing yet') }
  const write = vi.fn<ReplyWriter>(() => new Promise(resolve => { release = resolve }))
  const install = vi.fn<RacerModel['install']>(async report => { report(.42); return write })
  const { screen, chat, click, finish } = mount({ cached: async () => undefined, install })
  await vi.waitFor(() => expect(screen.textContent).toContain('105 MB'))
  expect(install).not.toHaveBeenCalled()
  const glass = document.createElement('lg-panel')
  requireFixture(screen.querySelector('.driver-balloon')).prepend(glass)
  click('racer-download')
  expect(screen.textContent).toContain('42%')
  expect(glass.isConnected).toBe(true)
  expect(screen.querySelector('.driver-dot')).toBeNull()
  await vi.waitFor(() => expect(screen.querySelectorAll('.driver-dot')).toHaveLength(3))
  expect(screen.querySelector('[aria-label="Racer is typing"]')?.textContent).toBe('...')
  expect(finish).not.toHaveBeenCalled()
  expect(write.mock.calls[0]?.[0]).toEqual({
    racer: 'red',
    exchange: { voice: chat.exchange.voice, opening: chat.exchange.opening, story: chat.exchange.story },
    memory: '',
    choice: { text: chat.exchange.choices.find(item => item.tone === 'sarcastic')?.text, tone: 'sarcastic' },
  })
  release('Who needs doors anyway?')
  await vi.waitFor(() => expect(screen.textContent).toContain('Who needs doors anyway?'))
  expect(screen.querySelector('.driver-dot')).toBeNull()
  expect(finish).toHaveBeenCalledExactlyOnceWith('sarcastic')
  expect(glass.isConnected).toBe(true)
  click('racer-speech')
  expect(screen.children).toHaveLength(0)
})

it('uses the cached writer and cancels on Escape without saving a choice', async () => {
  const install = vi.fn<RacerModel['install']>()
  const write = vi.fn<ReplyWriter>(() => new Promise(() => undefined))
  const { screen, finish } = mount({ cached: async () => write, install })
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
  screen.querySelector('.driver-close')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(write.mock.calls[0]?.[1].aborted).toBe(true)
  expect(install).not.toHaveBeenCalled()
  expect(finish.mock.calls).toEqual([[]])
  expect(screen.children).toHaveLength(0)
})

it('allows retry after a storage error and preserves the original selection', async () => {
  const write = vi.fn<ReplyWriter>(async () => 'A clean getaway!')
  const install = vi.fn<RacerModel['install']>().mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError')).mockResolvedValue(write)
  const { screen, click, finish } = mount({ cached: async () => undefined, install })
  await vi.waitFor(() => expect(screen.textContent).toContain('105 MB'))
  click('racer-download')
  await vi.waitFor(() => expect(screen.textContent).toContain('Storage full'))
  expect(finish).not.toHaveBeenCalled()
  click('racer-retry')
  await vi.waitFor(() => expect(screen.textContent).toContain('105 MB'))
  click('racer-download')
  await vi.waitFor(() => expect(screen.textContent).toContain('A clean getaway!'))
  expect(finish).toHaveBeenCalledExactlyOnceWith('sarcastic')
})
