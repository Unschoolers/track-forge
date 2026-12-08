import { CAR_IDS } from '@/domain/model'
import { CAR_PALETTE, featuredPaintCar, getCarPaint, PAINT_COLORS, PAINT_IDS, paintDropRate, paintRarity, paintUnlockCost } from '@/domain/progression/carPaint'
import type { QuestLedger } from '@/domain/progression/quests'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createUiSurface, element } from '@/ui/dom'

/** Shared read-only inventory. Each color funds its own unlock, never a generic wallet. */
export function createPaintCollection(ledger: QuestLedger): HTMLElement {
  const section = createUiSurface('section', 'paint-collection', 'dense')
  section.setAttribute('aria-label', 'Paint collection')
  const featured = featuredPaintCar(ledger.weekly.id)
  let unlocked = 0
  const groups: HTMLElement[] = []
  for (const car of CAR_IDS) {
    const group = createUiSurface('section', 'paint-collection-car', 'dense')
    const label = car.charAt(0).toUpperCase() + car.slice(1)
    group.dataset.paintCar = car
    group.append(element('h4', 'paint-collection-heading', car === featured ? `${label} · ★ Featured` : label))
    const grid = element('div', 'paint-collection-grid')
    for (const color of CAR_PALETTE[car]) {
      const owned = getCarPaint(ledger.paintGarage, car).owned.includes(color)
      if (owned) unlocked++
      grid.append(createPaintCollectionTile(ledger, car, color, featured, owned))
    }
    group.append(grid)
    groups.push(group)
  }
  section.append(element('h3', 'paint-collection-heading', `${unlocked}/${PAINT_IDS.length} colors unlocked`),
    element('p', 'modal-subtitle', 'Daily rewards: all cars. Weekly: featured car. Odds per car.'), ...groups)
  return section
}


function createPaintCollectionTile(ledger: QuestLedger, car: typeof CAR_IDS[number], color: typeof PAINT_IDS[number], featured: typeof CAR_IDS[number], owned: boolean): HTMLElement {
  const entry = PAINT_COLORS[color]
  const cost = paintUnlockCost(car, color)
  if (cost === undefined) throw new Error('Missing paint unlock cost')
  const count = ledger.inventory[color]
  const item = createUiSurface('div', 'paint-collection-item', 'dense')
  item.dataset.paintColor = color
  item.dataset.paintRarity = paintRarity(car, color) ?? 'Legacy'
  item.style.setProperty('--paint-swatch', entry.swatch)
  item.dataset.paintState = owned ? 'owned' : count >= cost ? 'available' : 'locked'
  item.append(createSprayCanIcon(color), element('strong', undefined, entry.label),
    element('span', 'paint-collection-rarity', `${paintRarity(car, color)} · ${paintDropRate(car, color, featured)}%`))
  if (owned) {
    item.append(element('span', 'paint-collection-owned', '✓ Unlocked'),
      element('span', 'paint-collection-count', `${count} cans`))
  } else {
    const meter = element('progress', 'paint-collection-progress')
    meter.max = cost
    meter.value = Math.min(count, cost)
    meter.setAttribute('aria-label', `${entry.label} matching cans`)
    item.append(element('span', 'paint-collection-count', `${count}/${cost}`), meter)
    if (count >= cost) item.append(element('span', 'paint-collection-owned', 'Ready to unlock'))
  }
  return item
}
