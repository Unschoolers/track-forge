import type { RacerCardRarity } from '@/domain/progression/racerCards'
import { emitMenuSound } from '@/ui/menuSound'
import { createRewardParticles } from './rewardParticles'
import { cancelRewardSound } from '@/ui/menuSound'
import './cardCelebration.css'

const FLIP_DELAY = 1400
const AVATAR_DELAY = 1950

const COLORS: Record<RacerCardRarity, string> = {
  Common: '#74b2eb', Rare: '#9adfff', 'Super Rare': '#d6a8ff', Legendary: '#ffcf68',
}

/** Timers and sound belong to this reveal, and are cancelled on skip or removal. */
export function createCardCelebration(root: HTMLElement, stage: HTMLElement, rarity: RacerCardRarity) {
  let timers: number[] = []
  let observer: MutationObserver | undefined
  let charging = false
  const particles = createRewardParticles(COLORS[rarity], 'card')

  function cancel() {
    for (const timer of timers) window.clearTimeout(timer)
    timers = []
    observer?.disconnect()
    observer = undefined
    if (charging) cancelRewardSound(root)
    charging = false
    particles.remove()
    delete root.dataset.celebration
  }

  function start(flip: () => void, avatar: () => void) {
    if (!root.isConnected || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      flip()
      avatar()
      return
    }
    charging = true
    root.dataset.celebration = 'charge'
    stage.append(particles)
    emitMenuSound(root, 'reward-charge')
    observer = new MutationObserver(() => { if (!root.isConnected) cancel() })
    observer.observe(document, { childList: true, subtree: true })
    const later = (delay: number, action: () => void) => window.setTimeout(() => {
      if (!root.isConnected) { cancel(); return }
      action()
    }, delay)
    timers = [
      later(FLIP_DELAY, () => {
        charging = false
        root.dataset.celebration = 'flip'
        flip()
        emitMenuSound(root, 'reward-flip')
      }),
      later(AVATAR_DELAY, () => {
        root.dataset.celebration = 'complete'
        avatar()
        emitMenuSound(root, 'reward-avatar')
        observer?.disconnect()
        observer = undefined
        timers = []
      }),
    ]
  }
  return { start, cancel }
}
