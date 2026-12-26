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
const context = { racer, exchange, choice, memory: '## Past\n- Weekly Cup rank 1 of 18.' }

beforeEach(() => { vi.clearAllMocks() })

it('uses the selected line and personality with bounded player facts but without identifiers or scripted reactions', () => {
  const prompt = racerPrompt(context)
  expect(prompt).toContain(exchange.opening)
  expect(prompt).toContain(choice.text)
  expect(prompt).toContain('playful troublemaker')
  expect(prompt).not.toContain(racer)
  expect(prompt).not.toContain(requireFixture(exchange.choices[0]).text)
  expect(prompt).not.toContain(choice.reaction)
  expect(prompt).toMatch(/<\|im_start\|>assistant\n$/)
  expect(prompt).toContain('No repetition, apologies or invented results.')
  expect(prompt).toContain(context.memory)
})

it.each([
  ['optimistic', 'Give a playful challenge'],
  ['angry', 'Ease the tension'],
  ['pessimistic', 'Offer one encouraging step'],
  ['sarcastic', 'Build on the joke'],
] as const)('gives the racer an intention for a %s choice without suggesting an answer', (tone, intent) => {
  const selected = requireFixture(exchange.choices.find(item => item.tone === tone))
  const prompt = racerPrompt({ ...context, choice: selected })
  expect(prompt).toContain(intent)
  expect(prompt).toContain(selected.text)
  expect(prompt).not.toContain(selected.reaction)
  const edited = { ...selected, reaction: 'An unrelated Studio preview.' }
  expect(racerPrompt({ ...context, choice: edited })).toBe(prompt)
})

it('uses only the installed GGUF, caps generation and releases the worker', async () => {
  const model = new Blob(['model'])
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: ' We can drift without doors. More chatter.' }] })
  const reply = await generateReply(model, context, new AbortController().signal)
  expect(reply).toBe('We can drift without doors.')
  expect(engine.setCompat).toHaveBeenCalledWith(null)
  expect(engine.loadModel).toHaveBeenCalledWith([model], expect.objectContaining({ n_gpu_layers: 0, n_threads: 1 }))
  expect(engine.createCompletion).toHaveBeenCalledWith(expect.objectContaining({
    prompt: racerPrompt(context), max_tokens: 36,
    temperature: .38, top_k: 24, top_p: .88, min_p: .06,
    repeat_penalty: 1.09, repeat_last_n: 48, frequency_penalty: .12,
    dry_multiplier: .85, dry_base: 1.75, dry_allowed_length: 2, dry_penalty_last_n: 64,
    logit_bias: [['.', 2.1], ['!', 1.4], ['?', .6]],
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
    .mockResolvedValueOnce({ choices: [{ text: 'Keep the doors for the pit stop!' }] })
  const line = await generateReply(new Blob(['model']), context, new AbortController().signal)
  expect(line).toBe('Keep the doors for the pit stop!')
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
    .rejects.toThrow('No specific racer reply')
  expect(engine.createCompletion).toHaveBeenCalledTimes(2)
  expect(engine.exit).toHaveBeenCalledOnce()
})

it('uses the same single retry budget for incomplete sentences and loops', async () => {
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: 'Too many words and no ending' }] })
    .mockResolvedValueOnce({ choices: [{ text: 'Keep the hairpin for a proper drift!' }] })
  await expect(generateReply(new Blob(['model']), context, new AbortController().signal)).resolves.toBe('Keep the hairpin for a proper drift!')
  expect(engine.createCompletion).toHaveBeenCalledTimes(2)
  expect(engine.loadModel).toHaveBeenCalledOnce()
})

it('fails after an echo and a truncated retry', async () => {
  engine.createCompletion.mockResolvedValueOnce({ choices: [{ text: 'Who needs doors?' }] })
    .mockResolvedValueOnce({ choices: [{ text: 'See you at' }] })
  await expect(generateReply(new Blob(['model']), context, new AbortController().signal)).rejects.toThrow('No specific racer reply')
  expect(engine.createCompletion).toHaveBeenCalledTimes(2)
  expect(engine.exit).toHaveBeenCalledOnce()
})
