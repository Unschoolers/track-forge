import { prepareLayeredRigArtwork, type RigArtworkIdentity } from './layeredRigAssets'
import type { LayeredRigPackage } from './layeredRigFormat'
import { createLayeredRigPreview } from './layeredRigPreview'

interface PlaybackOptions {
  readonly signal: AbortSignal
  readonly initiallyPaused?: boolean
  readonly sourceSha256?: string | undefined
  readonly onError: (error: unknown) => void
}

/** The caller owns the canvas and its static fallback. Abort when artwork or screen changes.
 * Resolve only after a successful first frame, then animate while the document is visible.
 */
export async function createRacerRigPlayback(
  canvas: HTMLCanvasElement, pkg: LayeredRigPackage, artwork: RigArtworkIdentity, options: PlaybackOptions,
) {
  const images = await prepareLayeredRigArtwork(pkg, artwork, options.sourceSha256, options.signal)
  options.signal.throwIfAborted()
  const preview = createLayeredRigPreview(canvas, fail)
  let disposed = false, paused = options.initiallyPaused ?? false

  function dispose() {
    if (disposed) return
    disposed = true
    options.signal.removeEventListener('abort', dispose)
    document.removeEventListener('visibilitychange', visibilityChanged)
    canvas.removeEventListener('webglcontextlost', contextLost)
    preview.dispose()
  }

  function fail(error: unknown) {
    if (disposed) return
    dispose()
    options.onError(error)
  }

  function contextLost() {
    fail(new Error('The racer artwork graphics context was lost.'))
  }

  function visibilityChanged() {
    try {
      if (document.hidden || paused) preview.stop()
      else preview.play()
    } catch (error) { fail(error) }
  }

  try {
    preview.load(pkg.manifest, images)
    if (!document.hidden && !paused) preview.play()
  } catch (error) {
    dispose()
    throw error
  }
  options.signal.addEventListener('abort', dispose, { once: true })
  document.addEventListener('visibilitychange', visibilityChanged)
  canvas.addEventListener('webglcontextlost', contextLost)
  return {
    present(): boolean {
      if (disposed) return false
      try {
        preview.redraw()
        return true
      } catch (error) {
        fail(error)
        return false
      }
    },
    tap() { if (!disposed && !paused && !document.hidden) preview.tap() },
    setPaused(value: boolean) {
      if (disposed || value === paused) return
      paused = value
      visibilityChanged()
    },
    dispose,
  }
}
