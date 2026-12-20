import { element } from '@/ui/dom'
import '@/styles/reward-particles.css'

const PARTICLES = 32
const TURN = Math.PI * 2

/** One finite burst. Particle travel scales with the card or paint scene on small screens. */
export function createRewardParticles(color: string, kind: 'paint' | 'card'): HTMLElement {
  const layer = element('span', 'reward-particles')
  layer.setAttribute('aria-hidden', 'true')
  layer.dataset.burst = kind
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return layer
  layer.style.setProperty('--spark-color', color)
  for (let index = 0; index < PARTICLES; index++) {
    const spark = element('i')
    const angle = TURN * index / PARTICLES
    // Alternate long and short throws so stars clear the artwork without forming a ring.
    const distance = 1 + ((index * 17) % 11) / 24
    const style = spark.style
    style.setProperty('--dx', (Math.cos(angle) * distance).toFixed(3))
    style.setProperty('--dy', (Math.sin(angle) * distance).toFixed(3))
    style.setProperty('--delay', `${index * 37 % 160}ms`)
    style.setProperty('--turn', `${index * 73 % 360}deg`)
    layer.append(spark)
  }
  return layer
}
