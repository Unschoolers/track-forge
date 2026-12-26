import { LoggerWithoutDebug, Wllama } from '@wllama/wllama'
import wasmUrl from '@wllama/wllama/esm/wasm/wllama.wasm?url'
import type { ReplyContext } from '@/application/racerReply'
import { characterForDriver } from '@/domain/dialogue/catalog'

const MAX_REPLY_TOKENS = 25
const MAX_REPLY_LENGTH = 90
const REPLY_DEADLINE_MS = 45_000
const VOICE = { bold: 'a fierce rival', sunny: 'an upbeat teammate', cool: 'a calm, precise driver', mischief: 'a playful troublemaker' }

// Give the tiny model the first few words of this specific reaction to keep the punchline on topic.
export function racerPrompt({ racer, exchange, choice }: ReplyContext) {
  const character = characterForDriver(racer)
  const role = `You are ${VOICE[exchange.voice]} in a racing game. ${character?.bio ?? ''}`
  const lead = choice.reaction.match(/^[^.!?\s]+(?: [^.!?\s]+){0,3}/u)?.[0] ?? ''
  const prompt = [
    `<|im_start|>system\n${role} Reply in one friendly sentence under 12 words. Use this idea: ${choice.reaction}<|im_end|>`,
    `<|im_start|>assistant\n${exchange.opening}<|im_end|>`,
    `<|im_start|>user\n${choice.text}<|im_end|>`,
    `<|im_start|>assistant\n${lead}`,
  ].join('\n')
  return { lead, prompt }
}

export function oneLine(content: string) {
  const text = content.trim().split(/[\r\n]/, 1)[0]?.trim()
  const sentence = text?.match(/^[^.!?<>]+[.!?]+(?=\s|$)/u)?.[0]
  if (!sentence || sentence.length > MAX_REPLY_LENGTH || !/\p{L}/u.test(sentence)) {
    throw new Error('No complete racer reply.')
  }
  return sentence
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
    signal.throwIfAborted()
    const { lead, prompt } = racerPrompt(context)
    const result = await engine.createCompletion({
      prompt, stream: false, temperature: .55, penalty_repeat: 1.1, max_tokens: MAX_REPLY_TOKENS,
      grammar: "root ::= (\" \" | \", \") [A-Za-z0-9] [A-Za-z0-9 ,'’–-]{0,47} [.!?]",
      abortSignal: signal,
    })
    signal.throwIfAborted()
    return oneLine(`${lead}${result.choices[0]?.text ?? ''}`)
  } finally {
    signal.removeEventListener('abort', stop)
    await engine.exit()
  }
}
