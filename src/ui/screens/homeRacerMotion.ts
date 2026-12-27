import { homeRacerRigSource } from '@/presentation/homeRacerRig'
import type { createRacerRigPlayback } from '@/presentation/racerMotion/layeredRigPlayback'

type Playback = Awaited<ReturnType<typeof createRacerRigPlayback>>
type Source = NonNullable<ReturnType<typeof homeRacerRigSource>>
const HALF = .5
const STARTUP_RIG_BUDGET_MS = 1500
const pendingRigs = new WeakMap<HTMLElement, { readonly ready: Promise<void>; readonly stop: () => void }>()

function pendingHomeRig(root: HTMLElement) {
  const screen = root.querySelector<HTMLElement>('[data-screen="home"]')
  return screen ? pendingRigs.get(screen) : undefined
}

/** Home mounts under the title, so wait for the actual player's first frame. */
export async function prepareStartupHomeRacerMotion(root: HTMLElement): Promise<void> {
  let pending = pendingHomeRig(root)
  if (!pending) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<'deadline'>(resolve => {
    timer = setTimeout(() => resolve('deadline'), STARTUP_RIG_BUDGET_MS)
  })
  try {
    while (pending) {
      if (await Promise.race([pending.ready, deadline]) === 'deadline') return
      pending = pendingHomeRig(root)
    }
  } finally {
    clearTimeout(timer)
  }
}

/** Leave the first Home on static art if its motion is still loading. */
export function finishStartupHomeRacerMotion(root: HTMLElement): void {
  pendingHomeRig(root)?.stop()
}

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

function startHomeMotion(screen: HTMLElement, image: HTMLImageElement, source: Source) {
  const life = new AbortController()
  const canvas = document.createElement('canvas')
  canvas.className = 'avatar-sticker home-racer-motion'
  canvas.setAttribute('aria-hidden', 'true')
  const url = image.src
  let playback: Playback | undefined
  const hidden = () => Boolean(image.hidden) || screen.classList.contains('avatar-placement-active')
  const synchronize = () => {
    canvas.style.cssText = image.style.cssText
    const paused = hidden()
    canvas.hidden = paused
    playback?.setPaused(paused)
    if (image.src !== url) cleanup()
  }
  const observer = new MutationObserver(synchronize)
  function cleanup() {
    life.abort()
    observer.disconnect()
    playback?.dispose()
    canvas.remove()
    delete image.dataset.rigReady
  }
  async function begin() {
    const [{ loadPublishedRacerRig }, { createRacerRigPlayback }] = await Promise.all([
      import('@/infrastructure/publishedRacerRig'),
      import('@/presentation/racerMotion/layeredRigPlayback'),
    ])
    life.signal.throwIfAborted()
    const rig = await loadPublishedRacerRig(source, url, life.signal)
    if (!rig || life.signal.aborted || !screen.isConnected || image.src !== url) return cleanup()
    playback = await createRacerRigPlayback(canvas, rig.pkg, rig.artwork, {
      signal: life.signal, onError: cleanup, ...(rig.sourceSha256 ? { sourceSha256: rig.sourceSha256 } : {}),
    })
    if (life.signal.aborted || !screen.isConnected) return cleanup()
    synchronize()
    if (life.signal.aborted) return
    image.after(canvas)
    image.dataset.rigReady = ''
    observer.observe(image, { attributes: true, attributeFilter: ['hidden', 'style', 'src'] })
    observer.observe(screen, { attributes: true, attributeFilter: ['class'] })
    screen.addEventListener('click', event => {
      if (!hidden() && hitsArtwork(event, image)) playback?.tap()
    }, { signal: life.signal })
  }
  const stopped = new Promise<void>(resolve => {
    life.signal.addEventListener('abort', () => resolve(), { once: true })
  })
  // Network/offline, source mismatch and unsupported WebGL retain the original image.
  const ready = Promise.race([begin().catch(cleanup), stopped]).finally(() => { pendingRigs.delete(screen) })
  pendingRigs.set(screen, { ready, stop: cleanup })
  return cleanup
}

export function bindHomeRacerMotion(screen: HTMLElement, state: { readonly overlay: { readonly type: string }; readonly quests?: Parameters<typeof homeRacerRigSource>[0] }): (() => void) | undefined {
  if (state.overlay.type !== 'none' || typeof WebGLRenderingContext === 'undefined' ||
    matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
  const image = screen.querySelector<HTMLImageElement>('.home-racer-avatar')
  const source = homeRacerRigSource(state.quests)
  if (!source || !image || image.hidden) return undefined
  return startHomeMotion(screen, image, source)
}
