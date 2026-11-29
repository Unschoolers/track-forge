import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'

export interface ParticlePoint { readonly x: number; readonly y: number }
export function centerOf(element: Element): ParticlePoint {
  const bounds = element.getBoundingClientRect()
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
}

const COLORS = ['#ff925c', '#ffd28c', '#fff2dc', '#ffb0d0', '#87e2ed']
const MAX_BURSTS = 5

/** Short compositor animations, no simulation loop and no pointer interception.
 * The layer is outside the rebuilt UI root so a synchronous navigation or claim
 * cannot cut off an effect. One host owns its entire lifecycle. */
export class MenuParticles {
  private layer: HTMLElement | undefined
  private readonly bursts = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
  private readonly motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')

  constructor(private readonly root: HTMLElement) {
    root.addEventListener('click', this.onClick, true)
    this.motion?.addEventListener?.('change', this.onMotion)
  }

  private readonly onClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element) || event.button !== 0) return
    const target = event.target
    if (!target.closest('.home-screen, .modal-overlay') ||
        target.closest('input, textarea, select, [contenteditable], button:disabled, [aria-disabled="true"]')) return
    const button = target.closest('button')
    const point = event.detail === 0 && button ? centerOf(button) : { x: event.clientX, y: event.clientY }
    this.sparkle(point)
  }

  private readonly onMotion = (): void => { if (this.motion?.matches) this.clear() }

  private remove(burst: HTMLElement): void {
    const timer = this.bursts.get(burst)
    if (timer !== undefined) clearTimeout(timer)
    this.bursts.delete(burst)
    burst.remove()
    if (this.bursts.size === 0) {
      this.layer?.remove()
      this.layer = undefined
    }
  }

  private clear(): void {
    for (const burst of this.bursts.keys()) this.remove(burst)
  }

  private makeBurst(point: ParticlePoint, kind: 'tap' | 'redeem', duration: number): HTMLElement | undefined {
    if (this.motion?.matches || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined
    while (this.bursts.size >= MAX_BURSTS) {
      const oldest = this.bursts.keys().next().value
      if (!oldest) break
      this.remove(oldest)
    }
    if (!this.layer) {
      this.layer = document.createElement('div')
      this.layer.className = 'menu-particle-layer'
      this.layer.setAttribute('aria-hidden', 'true')
      document.body.append(this.layer)
    }
    const burst = document.createElement('div')
    burst.className = 'menu-particle-burst'
    burst.dataset.particleKind = kind
    burst.style.left = `${point.x}px`
    burst.style.top = `${point.y}px`
    this.layer.append(burst)
    this.bursts.set(burst, setTimeout(() => this.remove(burst), duration))
    return burst
  }

  private scatter(burst: HTMLElement, count: number, reward: boolean, colors: readonly string[] = COLORS): void {
    for (let index = 0; index < count; index++) {
      const angle = 2 * Math.PI * index / count + Math.random() * .35
      const distance = reward ? 32 + Math.random() * 85 : 10 + Math.random() * 23
      const particle = document.createElement('span')
      particle.className = reward ? 'menu-particle menu-particle-paint' : 'menu-particle menu-particle-glint'
      particle.style.setProperty('--particle-x', `${Math.cos(angle) * distance}px`)
      particle.style.setProperty('--particle-y', `${Math.sin(angle) * distance}px`)
      particle.style.setProperty('--particle-turn', `${index * 37}deg`)
      particle.style.setProperty('--particle-size', `${reward ? 3 + Math.random() * 6 : 2 + Math.random() * 3}px`)
      particle.style.setProperty('--particle-color', reward ? colors[index % colors.length] ?? '#ff925c' : '#f3fbff')
      burst.append(particle)
    }
  }

  sparkle(point: ParticlePoint): void {
    const burst = this.makeBurst(point, 'tap', 420)
    if (!burst) return
    const ring = document.createElement('span')
    ring.className = 'menu-particle-ring'
    burst.append(ring)
    this.scatter(burst, this.root.dataset.graphicsQuality === 'low' ? 3 : 7, false)
  }

  redeem(origin: ParticlePoint, destination: ParticlePoint, cans: number, colors: readonly PaintColor[] = []): void {
    if (!Number.isSafeInteger(cans) || cans <= 0) return
    const burst = this.makeBurst(origin, 'redeem', 1150)
    if (!burst) return
    this.scatter(burst, this.root.dataset.graphicsQuality === 'low' ? 10 : 24, true, colors.length ? colors.map(color => PAINT_COLORS[color].swatch) : COLORS)
    for (let index = 0; index < Math.min(cans, 5); index++) {
      const flight = document.createElement('span')
      flight.className = 'menu-particle-can'
      flight.style.setProperty('--flight-x', `${destination.x - origin.x}px`)
      flight.style.setProperty('--flight-y', `${destination.y - origin.y}px`)
      flight.style.setProperty('--flight-arc', `${(index - (Math.min(cans, 5) - 1) / 2) * 38}px`)
      flight.style.animationDelay = `${index * 55}ms`
      flight.append(createSprayCanIcon(colors[index]))
      burst.append(flight)
    }
    const label = document.createElement('span')
    label.className = 'menu-particle-reward-label'
    label.textContent = `+${cans}`
    burst.append(label)
  }

  destroy(): void {
    this.root.removeEventListener('click', this.onClick, true)
    this.motion?.removeEventListener?.('change', this.onMotion)
    this.clear()
  }
}
