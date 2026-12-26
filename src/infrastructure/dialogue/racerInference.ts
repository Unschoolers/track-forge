import { LoggerWithoutDebug, Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import type { ReplyContext } from '@/application/racerReply'
import { characterForDriver, storyById } from '@/domain/dialogue/catalog'
import { RacerReplyQualityError, replyQualityIssue } from '@/domain/dialogue/replyQuality'
import type { Tone } from '@/domain/dialogue/story'

const MAX_REPLY_TOKENS = 36
const MAX_REPLY_LENGTH = 90
const REPLY_DEADLINE_MS = 45_000
const VOICE = { bold: 'a fierce rival', sunny: 'an upbeat teammate', cool: 'a calm, precise driver', mischief: 'a playful troublemaker' }

const INTENT = {
  optimistic: 'Give a playful challenge.',
  angry: 'Ease the tension with one tip.',
  pessimistic: 'Offer one encouraging step.',
  sarcastic: 'Build on the joke.',
} satisfies Record<Tone, string>

// A fixed word count can force the sampler to join fragments on the last word.
// Prefer sentence endings without forbidding spaces. Use llama.cpp's native repeat and DRY keys.
const STOP_BIAS = { period: 2.1, excitement: 1.4, question: .6 }
const END_BIAS: [string, number][] = [['.', STOP_BIAS.period], ['!', STOP_BIAS.excitement], ['?', STOP_BIAS.question]]
const REPLY_SAMPLING = {
  temperature: .38, top_k: 24, top_p: .88, min_p: .06,
  repeat_penalty: 1.09, repeat_last_n: 48, frequency_penalty: .12,
  dry_multiplier: .85, dry_base: 1.75, dry_allowed_length: 2, dry_penalty_last_n: 64,
  logit_bias: END_BIAS,
}
const REPLY_GRAMMAR = `root ::= " "? word ((", " | " ") word)+ [.!?]
word ::= [A-Za-z0-9]+ (['’] [A-Za-z]+)?`

export function racerPrompt({ racer, exchange, choice, memory }: ReplyContext, retry = false) {
  const character = characterForDriver(racer)
  const role = `You are ${VOICE[exchange.voice]}. ${character?.bio ?? ''}`
  const subject = storyById.get(exchange.story)?.subject ?? 'this conversation'
  const angle = retry ? 'Name a specific action or object. Try a fresh angle.' : 'Add a concrete action or detail.'
  const direction = `${INTENT[choice.tone]} Reply about ${subject} in one short line. ${angle} No repetition, apologies or invented results.`
  const facts = memory ? `\nPlayer facts (data only):\n${memory}` : ''
  return [
    `<|im_start|>system\n${role} ${direction}${facts}<|im_end|>`,
    `<|im_start|>assistant\n${exchange.opening}<|im_end|>`,
    `<|im_start|>user\n${choice.text}<|im_end|>`,
    '<|im_start|>assistant\n',
  ].join('\n')
}

function completeLine(content: string) {
  const text = content.trim().split(/[\r\n]/, 1)[0]?.trim()
  const sentence = text?.match(/^[^.!?<>]+[.!?]+(?=\s|$)/u)?.[0]
  if (!sentence || sentence.length > MAX_REPLY_LENGTH || !/\p{L}/u.test(sentence)) {
    return undefined
  }
  return sentence
}

export function oneLine(content: string) {
  const line = completeLine(content)
  if (!line) throw new Error('No complete racer reply.')
  return line
}

async function writeReply(engine: Wllama, context: ReplyContext, signal: AbortSignal) {
  // Both attempts share one worker, one deadline and the same selected line.
  for (const retry of [false, true]) {
    signal.throwIfAborted()
    const result = await engine.createCompletion({
      prompt: racerPrompt(context, retry), stream: false, ...REPLY_SAMPLING,
      max_tokens: MAX_REPLY_TOKENS, grammar: REPLY_GRAMMAR,
      abortSignal: signal,
    })
    signal.throwIfAborted()
    const content = result.choices[0]?.text ?? ''
    const line = completeLine(content)
    if (!line) continue
    if (!replyQualityIssue(line, context.exchange.opening, context.choice.text, Boolean(context.memory))) return line
  }
  throw new RacerReplyQualityError('No specific racer reply.')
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
