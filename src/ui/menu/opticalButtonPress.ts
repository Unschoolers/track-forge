import type { GlassPanel, createSpring } from '@/vendor/liquidglass/components.js'
import { glassPressChange } from '@/ui/menu/glassTouch'

// Match the upstream lg-button spring and geometry, without replacing the
// application's existing native button (listeners, selectors and hit area).
const pressGeometry = { x: -5, y: 2, w: 10, h: -4 }
const pressSpringOptions = { stiffness: 600, damping: 36 }

export type OpticalSpringFactory = typeof createSpring

export function attachOpticalButtonPress(button: HTMLElement, panel: HTMLElement, springFactory: OpticalSpringFactory): () => void {
  const optical = panel as GlassPanel
  const spring = springFactory(0, progress => {
    optical.surface.setDelta({
      x: pressGeometry.x * progress,
      y: pressGeometry.y * progress,
      w: pressGeometry.w * progress,
      h: pressGeometry.h * progress,
    })
  }, pressSpringOptions)
  const sync = () => {
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    spring.set(button.hasAttribute('data-glass-pressed') && !reducedMotion ? 1 : 0)
  }
  button.addEventListener(glassPressChange, sync)
  if (button.hasAttribute('data-glass-pressed')) sync()
  return () => {
    button.removeEventListener(glassPressChange, sync)
    spring.stop()
  }
}
