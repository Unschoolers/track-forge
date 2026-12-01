import { CAR_IDS } from '@/domain/model'
import { CAR_PALETTE, featuredPaintCar, getCarPaint, PAINT_COLORS, PAINT_IDS, paintDropRate, paintRarity, paintUnlockCost } from '@/domain/progression/carPaint'
import type { QuestLedger } from '@/domain/progression/quests'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { element } from '@/ui/dom'

/** Shared read-only inventory. Each color funds its own unlock, never a generic wallet. */
export function createPaintCollection(ledger: QuestLedger): HTMLElement {
  const section = element('section', 'paint-collection')
  section.setAttribute('aria-label', 'Paint collection')
  const featured = featuredPaintCar(ledger.weekly.id)
  let unlocked = 0
  const groups: HTMLElement[] = []
  for (const car of CAR_IDS) {
    const group = element('section', 'paint-collection-car')
    const label = car.charAt(0).toUpperCase() + car.slice(1)
    group.dataset.paintCar = car
    group.append(element('h4', 'paint-collection-heading', car === featured ? `${label} · ★ Featured` : label))
    const grid = element('div', 'paint-collection-grid')
    for (const color of CAR_PALETTE[car]) {
      const entry = PAINT_COLORS[color]
      const cost = paintUnlockCost(car, color)
      if (cost === undefined) throw new Error('Missing paint unlock cost')
      const count = ledger.inventory[color]
      const owned = getCarPaint(ledger.paintGarage, car).owned.includes(color)
      if (owned) unlocked++
      const item = element('div', 'paint-collection-item')
      item.dataset.paintColor = color
      item.dataset.paintRarity = paintRarity(car, color) ?? 'Legacy'
      item.style.setProperty('--paint-swatch', entry.swatch)
      const meter = element('progress', 'paint-collection-progress')
      meter.max = cost
      meter.value = Math.min(count, cost)
      meter.setAttribute('aria-label', `${entry.label} matching cans`)
      const status = owned ? 'Unlocked' : count >= cost ? 'Ready to unlock' : `${count}/${cost}`
      item.append(createSprayCanIcon(color), element('strong', undefined, entry.label),
        element('span', 'paint-collection-rarity', `${paintRarity(car, color)} · ${paintDropRate(car, color, featured)}%`),
        element('span', 'paint-collection-count', owned ? `${count} cans` : status), meter)
      if (owned) item.append(element('span', 'paint-collection-owned', status))
      if (!owned && count >= cost) item.append(element('span', 'paint-collection-owned', `${count} cans`))
      grid.append(item)
    }
    group.append(grid)
    groups.push(group)
  }
  section.append(element('h3', 'paint-collection-heading', `${unlocked}/${PAINT_IDS.length} colors unlocked`),
    element('p', 'modal-subtitle', 'Collect matching cans to unlock a finish in the garage. Daily rewards: all cars. Weekly rewards: featured car only. Odds shown per car.'), ...groups)
  return section
}
