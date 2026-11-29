import { CAR_IDS } from '@/domain/model'
import { CAR_PALETTE, getCarPaint, PAINT_COLORS, PAINT_IDS } from '@/domain/progression/carPaint'
import type { QuestLedger } from '@/domain/progression/quests'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { element } from '@/ui/dom'

/** Shared read-only inventory. Each color funds its own unlock, never a generic wallet. */
export function createPaintCollection(ledger: QuestLedger): HTMLElement {
  const section = element('section', 'paint-collection')
  section.setAttribute('aria-label', 'Paint collection')
  const grid = element('div', 'paint-collection-grid')
  let unlocked = 0
  for (const color of PAINT_IDS) {
    const entry = PAINT_COLORS[color]
    const count = ledger.inventory[color]
    const car = CAR_IDS.find(id => (CAR_PALETTE[id] as readonly string[]).includes(color))
    const owned = car !== undefined && getCarPaint(ledger.paintGarage, car).owned.includes(color)
    if (owned) unlocked++
    const item = element('div', 'paint-collection-item')
    item.dataset.paintColor = color
    item.style.setProperty('--paint-swatch', entry.swatch)
    const meter = element('progress', 'paint-collection-progress')
    meter.max = entry.cost
    meter.value = Math.min(count, entry.cost)
    meter.setAttribute('aria-label', `${entry.label} matching cans`)
    const status = owned ? 'Unlocked' : count >= entry.cost ? 'Ready to unlock' : `${count}/${entry.cost}`
    item.append(createSprayCanIcon(color), element('strong', undefined, entry.label),
      element('span', 'paint-collection-count', owned ? `${count} cans` : status), meter)
    if (owned) item.append(element('span', 'paint-collection-owned', status))
    if (!owned && count >= entry.cost) item.append(element('span', 'paint-collection-owned', `${count} cans`))
    grid.append(item)
  }
  section.append(element('h3', 'paint-collection-heading', `${unlocked}/${PAINT_IDS.length} colors unlocked`),
    element('p', 'modal-subtitle', 'Collect matching cans to unlock a finish in the garage.'), grid)
  return section
}
