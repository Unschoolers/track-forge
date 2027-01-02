import { homeRacerRigSource } from '@/presentation/homeRacerRig'
import type { createRacerRigPlayback } from '@/presentation/racerMotion/layeredRigPlayback'

type Playback = Awaited<ReturnType<typeof createRacerRigPlayback>>
type Source = NonNullable<ReturnType<typeof homeRacerRigSource>>
const HALF = .5
const STARTUP_RIG_BUDGET_MS = 5000

function hitsArtwork(event: MouseEvent, image: HTMLImageElement): boolean {
  // Do not intercept the menu's actions, dialogue choices or placement gestures.
  if (event.target instanceof Element && event.target.closest('button, a, input, select, textarea, [role="button"]')) return false
  const box = image.getBoundingClientRect()
  const ratio = image.naturalWidth / image.naturalHeight
  if (!ratio) return false
  const height = Math.min(box.height, box.width / ratio)
  const width = height * ratio
  // Expanded dialogue aligns the contained artwork to the top.
  const vertical = getComputedStyle(image).objectPosition.split(' ').at(-1)
  const centerY = box.top + (vertical === 'top' || vertical === '0%' ? height : box.height) * HALF
  return Math.abs(event.clientX - box.left - box.width * HALF) <= width * HALF &&
    Math.abs(event.clientY - centerY) <= height * HALF
}

interface Target {
  readonly screen: HTMLElement
  readonly image: HTMLImageElement
}

function sameSource(left: Source, right: Source): boolean {
  if (left.kind === 'bundled') return right.kind === 'bundled' && left.key === right.key
  return right.kind === 'uploaded' && left.id === right.id && left.revision === right.revision
}

/** One Home visit can span several UI rebuilds while account sync runs. */
class HomeRig {
  readonly ready: Promise<void>
  private readonly life = new AbortController()
  private readonly canvas = document.createElement('canvas')
  private readonly observer = new MutationObserver(() => this.synchronize())
  private readonly url: string
  private playback: Playback | undefined

  constructor(
    private target: Target,
    private readonly source: Source,
    private readonly owner: string | undefined,
    private covered: boolean,
  ) {
    this.url = target.image.src
    this.canvas.className = 'avatar-sticker home-racer-motion'
    this.canvas.setAttribute('aria-hidden', 'true')
    this.observe()
    const stopped = new Promise<void>(resolve => {
      this.life.signal.addEventListener('abort', () => resolve(), { once: true })
    })
    // Keep the placed image available for dialogue geometry and static fallback.
    const decoded = covered ? target.image.decode?.() : undefined
    const prepared = Promise.allSettled([decoded, this.load().catch(() => this.dispose())])
    this.ready = Promise.race([prepared, stopped]).then(() => undefined)
  }

  matches(source: Source, url: string, owner: string | undefined) {
    return this.owner === owner && this.url === url && sameSource(this.source, source)
  }

  rebind(target: Target) {
    // Failed or unavailable art stays static for this visit, including sync refreshes.
    this.detach()
    this.target = target
    if (this.life.signal.aborted) return
    this.observe()
    this.synchronize()
  }

  enterGame() {
    this.covered = false
    // The startup deadline bounds the wait, not the rig lifetime. Keep preparing
    // the current Home's art if entry happens before its first frame.
    this.synchronize(true)
  }

  dispose() {
    if (this.life.signal.aborted) return
    this.life.abort()
    this.detach()
    this.playback?.dispose()
    this.playback = undefined
    this.canvas.remove()
  }

  private observe() {
    const { screen, image } = this.target
    this.observer.observe(image, { attributes: true, attributeFilter: ['hidden', 'style', 'src'] })
    this.observer.observe(screen, { attributes: true, attributeFilter: ['class'] })
    screen.addEventListener('click', this.onClick)
  }

  private detach() {
    this.observer.disconnect()
    this.target.screen.removeEventListener('click', this.onClick)
    delete this.target.image.dataset.rigReady
  }

  private readonly onClick = (event: MouseEvent) => {
    if (this.playback && !this.covered && !this.canvas.hidden && hitsArtwork(event, this.target.image)) this.playback.tap()
  }

  private synchronize(present = false) {
    const { image, screen } = this.target
    if (image.src !== this.url || !screen.isConnected) return this.dispose()
    const playback = this.playback
    if (!playback) return
    this.canvas.style.cssText = image.style.cssText
    const hidden = Boolean(image.hidden) || screen.classList.contains('avatar-placement-active')
    const revealing = this.canvas.hidden && !hidden
    const moved = image.nextElementSibling !== this.canvas
    this.canvas.hidden = hidden
    if (moved) image.after(this.canvas)
    // The prepared WebGL buffer is not preserved across compositing. Present a
    // fresh frame after attachment or entry, before hiding the static artwork.
    if (!hidden && (moved || revealing || present) && !playback.present()) return
    image.dataset.rigReady = ''
    playback.setPaused(this.covered || hidden)
  }

  private async load() {
    const { signal } = this.life
    const [{ loadPublishedRacerRig }, { createRacerRigPlayback }] = await Promise.all([
      import('@/infrastructure/publishedRacerRig'),
      import('@/presentation/racerMotion/layeredRigPlayback'),
    ])
    signal.throwIfAborted()
    const rig = await loadPublishedRacerRig(this.source, this.url, signal)
    if (!rig || signal.aborted || !this.target.screen.isConnected || this.target.image.src !== this.url) return this.dispose()
    const playback = await createRacerRigPlayback(this.canvas, rig.pkg, rig.artwork, {
      signal, initiallyPaused: this.covered, onError: () => this.dispose(), sourceSha256: rig.sourceSha256,
    })
    if (signal.aborted) return playback.dispose()
    this.playback = playback
    this.synchronize()
  }
}

export class HomeRacerMotion {
  private current: HomeRig | undefined
  private covered = true

  show(screen: HTMLElement, quests: Parameters<typeof homeRacerRigSource>[0], owner?: string) {
    const image = screen.querySelector<HTMLImageElement>('.home-racer-avatar')
    if (!image || image.hidden || typeof WebGLRenderingContext === 'undefined' ||
      matchMedia('(prefers-reduced-motion: reduce)').matches) return this.clear()
    const source = homeRacerRigSource(quests)
    if (!source) return this.clear()
    const target = { screen, image }
    if (this.current?.matches(source, image.src, owner)) return this.current.rebind(target)
    this.clear()
    this.current = new HomeRig(target, source, owner, this.covered)
  }

  clear() {
    this.current?.dispose()
    this.current = undefined
  }

  /** Account restoration may change the racer. Share one deadline across replacements. */
  async prepareStartup(): Promise<void> {
    if (!this.current) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<'deadline'>(resolve => {
      timer = setTimeout(() => resolve('deadline'), STARTUP_RIG_BUDGET_MS)
    })
    try {
      while (this.current) {
        const rig: HomeRig = this.current
        if (await Promise.race([rig.ready, deadline]) === 'deadline' || this.current === rig) return
      }
    } finally {
      clearTimeout(timer)
    }
  }

  enterGame() {
    this.covered = false
    this.current?.enterGame()
  }
}
