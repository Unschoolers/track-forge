import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_PALETTE, PAINT_COLORS, PAINT_RARITIES, paintRarity, type PaintReward } from '@/domain/progression/carPaint'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { button, element } from '@/ui/dom'

export function createPaintRewardReveal(rewards: readonly PaintReward[], close: () => void): HTMLElement {
  const panel = element('section', 'paint-reward-reveal')
  panel.setAttribute('aria-label', 'Paint rewards received')
  const total = rewards.reduce((sum, item) => sum + item.count, 0)
  const title = element('h3', 'paint-reward-title', 'Fresh paint!')
  const subtitle = element('p', 'paint-reward-total', `+${total} cans added to your collection`)
  subtitle.setAttribute('role', 'status')
  const grid = element('div', 'paint-reward-grid')
  const entries = rewards.flatMap(reward => {
    const car: CarId | undefined = CAR_IDS.find(id => (CAR_PALETTE[id] as readonly string[]).includes(reward.color))
    const rarity = car && paintRarity(car, reward.color)
    return car && rarity ? [{ ...reward, car, rarity }] : []
  }).sort((a, b) => PAINT_RARITIES.indexOf(b.rarity) - PAINT_RARITIES.indexOf(a.rarity))
  for (const { color, count, car, rarity } of entries) {
    const card = element('article', 'paint-reward-card')
    card.dataset.paintColor = color
    card.dataset.paintRarity = rarity
    card.style.setProperty('--reward-swatch', PAINT_COLORS[color].swatch)
    card.append(element('span', 'paint-reward-rarity', rarity), createSprayCanIcon(color),
      element('strong', 'paint-reward-quantity', `×${count}`),
      element('strong', 'paint-reward-name', PAINT_COLORS[color].label),
      element('span', 'paint-reward-car', `${car.charAt(0).toUpperCase()}${car.slice(1)} car`))
    grid.append(card)
  }
  panel.append(title, subtitle, grid, button('Continue', 'dismiss-paint-reward', close, 'button button-primary'))
  return panel
}
