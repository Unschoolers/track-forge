import { LoggerWithoutDebug, Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import type { ReplyContext } from '@/application/racerReply'
import { characterForDriver } from '@/domain/dialogue/catalog'
import { repeatsDialogue } from '@/domain/dialogue/repetition'
import type { Tone } from '@/domain/dialogue/story'

const MAX_REPLY_TOKENS = 25
const MAX_REPLY_LENGTH = 90
const REPLY_DEADLINE_MS = 45_000
const VOICE = { bold: 'a fierce rival', sunny: 'an upbeat teammate', cool: 'a calm, precise driver', mischief: 'a playful troublemaker' }

const INTENT = {
  optimistic: 'Playfully challenge your teammate to back up their confidence.',
  angry: 'Defuse the tension with a practical suggestion.',
  pessimistic: 'Encourage your teammate with one small step they can try.',
  sarcastic: 'Play along with the joke and add a funny twist.',
} satisfies Record<Tone, string>

// End on a word boundary. A character cap used to force punctuation in the middle of a word.
const REPLY_GRAMMAR = `root ::= " "? word ((", " | " ") word){2,10} [.!?]
word ::= [A-Za-z0-9]+ (['’] [A-Za-z]+)?`

export function racerPrompt({ racer, exchange, choice }: ReplyContext, retry = false) {
  const character = characterForDriver(racer)
  const role = `You are ${VOICE[exchange.voice]} in a racing game. ${character?.bio ?? ''}`
  const angle = retry ? 'Change the subject slightly and say what you will do next.' : 'Add a new detail.'
  const direction = `Reply in one short friendly sentence. ${angle} Never repeat yourself or quote either speaker.`
  return [
    `<|im_start|>system\n${role} ${INTENT[choice.tone]} ${direction}<|im_end|>`,
    `<|im_start|>assistant\n${exchange.opening}<|im_end|>`,
    `<|im_start|>user\n${choice.text}<|im_end|>`,
    '<|im_start|>assistant\n',
  ].join('\n')
}

export function oneLine(content: string) {
  const text = content.trim().split(/[\r\n]/, 1)[0]?.trim()
  const sentence = text?.match(/^[^.!?<>]+[.!?]+(?=\s|$)/u)?.[0]
  if (!sentence || sentence.length > MAX_REPLY_LENGTH || !/\p{L}/u.test(sentence)) {
    throw new Error('No complete racer reply.')
  }
  return sentence
}

async function writeReply(engine: Wllama, context: ReplyContext, signal: AbortSignal) {
  // Both attempts share one worker, one deadline and the same selected line.
  for (const retry of [false, true]) {
    signal.throwIfAborted()
    const result = await engine.createCompletion({
      prompt: racerPrompt(context, retry), stream: false, temperature: .55, frequency_penalty: .35,
      max_tokens: MAX_REPLY_TOKENS, grammar: REPLY_GRAMMAR,
      abortSignal: signal,
    })
    signal.throwIfAborted()
    const line = oneLine(result.choices[0]?.text ?? '')
    if (!repeatsDialogue(line, context.exchange.opening, context.choice.text)) return line
  }
  throw new Error('Racer repeated the conversation.')
}

export async function generateReply(model: Blob, context: ReplyContext, lifetime: AbortSignal) {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(REPLY_DEADLINE_MS)])
  signal.throwIfAborted()
  const engine = new Wllama({ default: wasmUrl }, { suppressNativeLog: true, logger: LoggerWithoutDebug })
  // Use only the shipped runtime. Never ask a CDN to supply executable code.
  engine.setCompat(null)
  const stop = () => { void engine.exit().catch(() => console.warn('Could not stop racer inference.')) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    await engine.loadModel([model], { n_threads: 1, n_ctx: 512, n_batch: 128, n_gpu_layers: 0, warmup: false })
    return await writeReply(engine, context, signal)
  } finally {
    signal.removeEventListener('abort', stop)
    await engine.exit()
  }
}
