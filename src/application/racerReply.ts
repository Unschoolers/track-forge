import { RacerReplyQualityError } from '@/domain/dialogue/replyQuality'
import type { Exchange, Tone } from '@/domain/dialogue/story'

export interface ReplyContext {
  readonly racer: string
  readonly memory: string
  readonly exchange: Pick<Exchange, 'voice' | 'opening' | 'story'>
  readonly choice: Pick<Exchange['choices'][number], 'text' | 'tone'>
}

export type ReplyWriter = (context: ReplyContext, signal: AbortSignal) => Promise<string>
export interface RacerModel {
  cached(signal: AbortSignal): Promise<ReplyWriter | undefined>
  install(progress: (fraction: number) => void, signal: AbortSignal): Promise<ReplyWriter>
}

type Step =
  | { readonly kind: 'greet' | 'reply' | 'checking' | 'offer' | 'writing' }
  | { readonly kind: 'downloading'; readonly progress: number }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'end'; readonly line: string }

export class HomeConversation {
  private readonly lifetime = new AbortController()
  private readonly listeners = new Set<() => void>()
  private choice: ReplyContext['choice'] | undefined
  private state: Step = { kind: 'greet' }

  constructor(
    readonly exchange: Exchange,
    private readonly racer: string,
    private readonly model: RacerModel,
    private readonly finish: (tone?: Tone) => void,
    private readonly session: { memory(): string; current(): boolean },
  ) {}

  get step() { return this.state }
  get ending() { return this.state.kind === 'end' ? this.state.line : undefined }

  observe(draw: () => void, signal: AbortSignal) {
    this.listeners.add(draw)
    signal.addEventListener('abort', () => this.listeners.delete(draw), { once: true })
    draw()
  }

  private show(step: Step) {
    if (this.lifetime.signal.aborted) return
    this.state = step
    for (const draw of this.listeners) draw()
  }

  expand() {
    if (this.state.kind === 'greet') this.show({ kind: 'reply' })
  }

  answer(tone: Tone) {
    if (this.state.kind !== 'reply') return
    this.choice = this.exchange.choices.find(item => item.tone === tone)
    if (this.choice) void this.respond(this.choice, false)
  }

  download() {
    if (this.state.kind === 'offer' && this.choice) void this.respond(this.choice, true)
  }

  retry() {
    if (this.state.kind === 'error' && this.choice) void this.respond(this.choice, false)
  }

  private async respond(choice: ReplyContext['choice'], install: boolean) {
    const { signal } = this.lifetime
    if (signal.aborted) return
    const progress = (value: number) => this.show({ kind: 'downloading', progress: value })
    if (install) progress(0)
    else this.show({ kind: 'checking' })
    try {
      const write = install ? await this.model.install(progress, signal) : await this.model.cached(signal)
      if (!write) return this.show({ kind: 'offer' })
      signal.throwIfAborted()
      this.show({ kind: 'writing' })
      const { voice, opening, story } = this.exchange
      const { tone, text } = choice
      if (!this.session.current()) return this.stop()
      const line = await write({ racer: this.racer, exchange: { voice, opening, story }, choice: { tone, text }, memory: this.session.memory() }, signal)
      signal.throwIfAborted()
      if (!this.session.current()) return this.stop()
      this.complete(choice.tone, line)
    } catch (error) {
      this.recover(choice.tone, error)
    }
  }

  private recover(tone: Tone, error: unknown) {
    if (this.lifetime.signal.aborted || !this.session.current()) return this.stop()
    if (error instanceof RacerReplyQualityError) {
      const reaction = this.exchange.choices.find(item => item.tone === tone)?.reaction
      if (reaction) return this.complete(tone, reaction)
    }
    const message = replyError(error, this.state.kind)
    console.warn(message)
    this.show({ kind: 'error', message })
  }

  private complete(tone: Tone, line: string) {
    this.finish(tone)
    this.show({ kind: 'end', line })
  }

  stop() {
    this.lifetime.abort()
    this.listeners.clear()
  }

  dismiss() {
    this.stop()
    this.finish()
  }
}

function replyError(error: unknown, phase: Step['kind']) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'Storage full. Free up space and try again.'
  if (phase === 'downloading') return 'Download failed. Check your connection and storage.'
  if (phase === 'checking') return 'Couldn’t open local storage.'
  return 'Couldn’t write a reply on this device.'
}
