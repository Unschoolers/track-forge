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
  const prompt = racerPrompt(context)
  expect(prompt).toContain(exchange.opening)
  expect(prompt).toContain(choice.text)
  expect(prompt).toContain('playful troublemaker')
  expect(prompt).not.toContain(racer)
  expect(prompt).not.toContain(requireFixture(exchange.choices[0]).text)
  expect(prompt).not.toContain(choice.reaction)
  expect(prompt).toMatch(/<\|im_start\|>assistant\n$/)
  expect(prompt).toContain('Never repeat yourself or quote either speaker.')
})

it.each([
  ['optimistic', 'Playfully challenge'],
  ['angry', 'Defuse the tension'],
  ['pessimistic', 'Encourage your teammate'],
  ['sarcastic', 'Play along with the joke'],
] as const)('gives the racer an intention for a %s choice without suggesting an answer', (tone, intent) => {
  const selected = requireFixture(exchange.choices.find(item => item.tone === tone))
  const prompt = racerPrompt({ racer, exchange, choice: selected })
  expect(prompt).toContain(intent)
  expect(prompt).toContain(selected.text)
  expect(prompt).not.toContain(selected.reaction)
  const edited = { ...selected, reaction: 'An unrelated Studio preview.' }
  expect(racerPrompt({ racer, exchange, choice: edited })).toBe(prompt)
})

it('uses only the installed GGUF, caps generation and releases the worker', async () => {
  const model = new Blob(['model'])
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: ' I prefer a sunroof. More chatter.' }] })
  const reply = await generateReply(model, context, new AbortController().signal)
  expect(reply).toBe('I prefer a sunroof.')
  expect(engine.setCompat).toHaveBeenCalledWith(null)
  expect(engine.loadModel).toHaveBeenCalledWith([model], expect.objectContaining({ n_gpu_layers: 0, n_threads: 1 }))
  expect(engine.createCompletion).toHaveBeenCalledWith(expect.objectContaining({
    prompt: racerPrompt(context), max_tokens: 25, frequency_penalty: .35,
    grammar: expect.stringContaining('word'),
  }))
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

it('retries an echo once on the same worker and deadline, without copying it into the next prompt', async () => {
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: 'Who needs doors!' }] })
    .mockResolvedValueOnce({ choices: [{ text: 'Time for a convertible!' }] })
  const line = await generateReply(new Blob(['model']), context, new AbortController().signal)
  expect(line).toBe('Time for a convertible!')
  expect(engine.loadModel).toHaveBeenCalledOnce()
  expect(engine.createCompletion).toHaveBeenCalledTimes(2)
  expect(engine.createCompletion).toHaveBeenNthCalledWith(2, expect.objectContaining({
    prompt: racerPrompt(context, true),
    abortSignal: engine.createCompletion.mock.calls[0]?.[0].abortSignal,
  }))
  expect(racerPrompt(context, true)).not.toBe(racerPrompt(context))
  expect(racerPrompt(context, true)).not.toContain('Who needs doors!')
  expect(engine.exit).toHaveBeenCalledOnce()
})

it('stops after a second looping reply without using the scripted reaction', async () => {
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: 'No, no, no.' }] })
    .mockResolvedValueOnce({ choices: [{ text: 'Try it, try it!' }] })
  await expect(generateReply(new Blob(['model']), context, new AbortController().signal))
    .rejects.toThrow('Racer repeated')
  expect(engine.createCompletion).toHaveBeenCalledTimes(2)
  expect(engine.exit).toHaveBeenCalledOnce()
})
