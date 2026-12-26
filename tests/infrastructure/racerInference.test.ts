import { beforeEach, expect, it, vi } from 'vitest'
import { BUNDLED_RACERS, defaultPersonality } from '@/domain/dialogue/identity'
import { composeExchange } from '@/domain/dialogue/conversation'
import { generateReply, oneLine, racerPrompt } from '@/infrastructure/dialogue/racerInference'
import { requireFixture } from '../fixtures/requireFixture'

const engine = vi.hoisted(() => ({
  exit: vi.fn(async () => undefined), setCompat: vi.fn(), loadModel: vi.fn(), createCompletion: vi.fn(),
}))
vi.mock('@wllama/wllama', () => ({
  LoggerWithoutDebug: console,
  Wllama: class {
    exit = engine.exit
    setCompat = engine.setCompat
    loadModel = engine.loadModel
    createCompletion = engine.createCompletion
  },
}))

const racer = BUNDLED_RACERS.green
const exchange = composeExchange(defaultPersonality(racer), [], () => 0, racer)
const choice = requireFixture(exchange.choices.find(reply => reply.tone === 'sarcastic'))
const context = { racer, exchange, choice }

beforeEach(() => { vi.clearAllMocks() })

it('uses the selected line and personality without sending account identifiers or serialized history', () => {
  const { prompt } = racerPrompt(context)
  expect(prompt).toContain(exchange.opening)
  expect(prompt).toContain(choice.text)
  expect(prompt).toContain('playful troublemaker')
  expect(prompt).not.toContain(racer)
  expect(prompt).not.toContain(requireFixture(exchange.choices[0]).text)
})

it('uses only the installed GGUF, caps generation and releases the worker', async () => {
  const model = new Blob(['model'])
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: ' weight. More chatter.' }] })
  const reply = await generateReply(model, context, new AbortController().signal)
  expect(reply).toBe('Doors are just extra weight.')
  expect(engine.setCompat).toHaveBeenCalledWith(null)
  expect(engine.loadModel).toHaveBeenCalledWith([model], expect.objectContaining({ n_gpu_layers: 0, n_threads: 1 }))
  expect(engine.createCompletion).toHaveBeenCalledWith(expect.objectContaining({ max_tokens: 25 }))
  expect(engine.exit).toHaveBeenCalledOnce()
})

it('shuts down during load and discards an interrupted response', async () => {
  const controller = new AbortController()
  engine.loadModel.mockImplementationOnce(async () => controller.abort())
  await expect(generateReply(new Blob(['model']), context, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(engine.exit).toHaveBeenCalled()
  expect(engine.createCompletion).not.toHaveBeenCalled()
})

it.each(['', 'One unfinished thought', 'One\nTwo.', '<|im_end|>.', '!', 'way too long '.repeat(10).concat('.')])(
  'rejects incomplete, malformed or oversized output %s', text => expect(() => oneLine(text)).toThrow(),
)
