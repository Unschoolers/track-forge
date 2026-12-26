import type { Exchange, Tone } from '@/domain/dialogue/story'

export const RACER_REPLY_DELAY_MS = 650

type Step =
  | { readonly kind: 'greet' | 'reply' | 'writing' }
  | { readonly kind: 'end'; readonly line: string }

/** A single authored exchange with a short theatrical pause before the selected reaction. */
export class HomeConversation {
  private stopped = false
  private failedSave = false
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly listeners = new Set<() => void>()
  private state: Step = { kind: 'greet' }

  constructor(
    readonly exchange: Exchange,
    private readonly finish: (tone?: Tone) => boolean,
    private readonly current: () => boolean,
  ) {}

  get step() { return this.state }
  get ending() { return this.state.kind === 'end' ? this.state.line : undefined }
  get saveError() { return this.failedSave }

  observe(draw: () => void, signal: AbortSignal) {
    if (!this.active() || signal.aborted) return
    this.listeners.add(draw)
    signal.addEventListener('abort', () => this.listeners.delete(draw), { once: true })
    draw()
  }

  private active() {
    return !this.stopped && this.current()
  }

  private show(step: Step) {
    if (!this.active()) return
    this.state = step
    for (const draw of this.listeners) draw()
  }

  expand() {
    if (this.state.kind === 'greet') this.show({ kind: 'reply' })
  }

  answer(tone: Tone) {
    if (!this.active() || this.state.kind !== 'reply') return
    const choice = this.exchange.choices.find(item => item.tone === tone)
    if (!choice) return
    this.failedSave = false
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.active()) return this.stop()
      this.failedSave = !this.finish(tone)
      this.show(this.failedSave ? { kind: 'reply' } : { kind: 'end', line: choice.reaction })
    }, RACER_REPLY_DELAY_MS)
    this.show({ kind: 'writing' })
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.timer = undefined
    this.listeners.clear()
  }

  dismiss() {
    const active = this.active()
    this.stop()
    if (active) this.finish()
  }
}
