/** Navigation state lasts for one owner session. Only non-destructive disclosures opt in. */
export class AdminPlaces {
  private readonly top = new Map<string, number>()
  private pending: ResizeObserver | undefined
  private cancel?: () => void

  constructor(private readonly content: HTMLElement) {}

  leave(id: string) {
    this.stop()
    this.top.set(id, this.content.scrollTop)
    this.content.scrollTop = 0
  }

  forget(id: string) { this.top.delete(id) }

  restore(id: string, workspace: HTMLElement) {
    this.stop()
    const target = this.top.get(id) ?? 0
    if (!target) return
    const restore = () => {
      this.content.scrollTop = target
      if (this.content.scrollTop >= target - 1) this.stop()
    }
    restore()
    if (this.content.scrollTop >= target - 1 || typeof ResizeObserver === 'undefined') return
    // Async lists may not yet be tall enough. A touch or keystroke takes priority.
    const controller = new AbortController()
    const timer = setTimeout(() => this.stop(), 4000)
    this.cancel = () => { controller.abort(); clearTimeout(timer) }
    for (const input of ['pointerdown', 'wheel', 'keydown']) {
      this.content.addEventListener(input, () => this.stop(), { signal: controller.signal, passive: true })
    }
    this.pending = new ResizeObserver(restore)
    this.pending.observe(workspace)
  }

  stop() {
    this.pending?.disconnect()
    this.pending = undefined
    this.cancel?.()
    delete this.cancel
  }

  reset() {
    this.stop()
    this.top.clear()
    this.content.scrollTop = 0
  }
}
