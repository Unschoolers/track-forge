import type { GlassController } from '@/vendor/liquidglass/liquid-glass.js'

/** One bounded optical strip; the CSS construction front remains authoritative.
 * No geometry is rebuilt per animation frame. The title owns its lifetime. */
export function attachTitleReveal(title: HTMLElement): () => void {
  const scan = title.querySelector<HTMLElement>('.title-screen__forge-scan')
  if (!scan) throw new Error('Track Forge title requires its construction front')
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const contrast = window.matchMedia('(prefers-contrast: more)')
  const transparency = window.matchMedia('(prefers-reduced-transparency: reduce)')
  let glass: GlassController | undefined
  let finished = false

  const clearGlass = () => {
    glass?.destroy()
    glass = undefined
    delete scan.dataset.titleOptics
  }
  const finish = () => {
    if (finished) return
    finished = true
    title.dataset.reveal = 'complete'
    clearGlass()
    scan.removeEventListener('animationend', onScanEnd)
    scan.removeEventListener('animationcancel', onScanEnd)
    motion.removeEventListener('change', onMotion)
    contrast.removeEventListener('change', onOpticalPreference)
    transparency.removeEventListener('change', onOpticalPreference)
  }
  const onScanEnd = (event: AnimationEvent) => {
    if (event.target === scan && event.animationName === 'title-scan') finish()
  }
  const onMotion = () => { if (motion.matches) finish() }
  const onOpticalPreference = () => { if (contrast.matches || transparency.matches) clearGlass() }

  if (motion.matches) {
    finish()
    return finish
  }

  scan.addEventListener('animationend', onScanEnd)
  scan.addEventListener('animationcancel', onScanEnd)
  motion.addEventListener('change', onMotion)
  contrast.addEventListener('change', onOpticalPreference)
  transparency.addEventListener('change', onOpticalPreference)
  title.dataset.reveal = 'playing'

  if (title.dataset.graphicsQuality !== 'low' && !contrast.matches && !transparency.matches &&
      typeof ResizeObserver !== 'undefined' && typeof CSS !== 'undefined' &&
      CSS.supports('backdrop-filter', 'url("#title-optics")')) {
    void import('@/vendor/liquidglass/liquid-glass.js').then(({ createGlass, engine }) => {
      if (finished || !title.isConnected || contrast.matches || transparency.matches || engine !== 'blink') return
      glass = createGlass(scan, {
        mode: 'backdrop', fit: true, radius: scan.offsetHeight / 2,
        refraction: 18, bezel: 1, curvature: 2, ior: 1.5, chroma: 0,
        specular: .65, specularWidth: 1, lightAngle: -90, mapScale: .75,
      })
      scan.dataset.titleOptics = ''
    }).catch(error => {
      console.warn('Title construction optics unavailable', error)
      clearGlass()
    })
  }
  return finish
}
