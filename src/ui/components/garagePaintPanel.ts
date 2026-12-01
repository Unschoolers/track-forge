import { CAR_PALETTE, featuredPaintCar, getCarPaint, PAINT_COLORS, paintDropRate, paintRarity, paintUnlockCost, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { CarId } from '@/domain/model'
import type { QuestSnapshot } from '@/application/progression/questService'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createMenuAction } from '@/ui/menu/menuControls'
import { element } from '@/ui/dom'

export function createGaragePaintPanel(car: CarId, snapshot: QuestSnapshot | undefined,
  select: ((car: CarId, paint: PaintChoice) => void) | undefined): HTMLElement {
  const content = element('div', 'garage-paint-choices')
  if (!snapshot || !select) {
    content.append(element('p', 'modal-subtitle', 'Paint inventory is unavailable on this device.'))
    return content
  }
  const { ledger, error } = snapshot
  if (snapshot.unavailable) {
    content.append(element('p', 'garage-error', error ?? 'Cloud inventory is unavailable.'))
    return content
  }
  const featured = featuredPaintCar(ledger.weekly.id)
  const current = getCarPaint(ledger.paintGarage, car)
  const heading = element('div', 'garage-paint-heading')
  heading.append(element('strong', undefined, 'Paint finish'),
    element('span', 'garage-paint-wallet', snapshot.source === 'cloud' ? 'Cloud inventory' : 'Device-local inventory'))
  content.append(heading, element('p', 'modal-subtitle', 'Collect matching cans to unlock a color. Costs vary by rarity. Owned paints equip for free. Odds per car.'))
  if (car === featured) content.append(element('p', 'modal-subtitle', '★ Featured this week · All weekly rewards are for this car'))
  if (error) {
    const message = element('p', 'garage-error', error)
    message.setAttribute('role', 'alert')
    content.append(message)
  }
  const grid = element('div', 'garage-paint-grid')
  const factory = createMenuAction(current.equipped === 'factory' ? 'Factory · Equipped' : 'Factory · Equip',
    `paint-${car}-factory`, () => select(car, 'factory'))
  factory.classList.add('garage-paint-factory')
  factory.setAttribute('aria-pressed', String(current.equipped === 'factory'))
  factory.disabled = Boolean(snapshot.readOnly) || current.equipped === 'factory'
  grid.append(factory)
  for (const paint of new Set<PaintColor>([...CAR_PALETTE[car], ...current.owned])) {
    const entry = PAINT_COLORS[paint]
    const rarity = paintRarity(car, paint)
    const rate = paintDropRate(car, paint, featured)
    const cost = paintUnlockCost(car, paint)
    const owned = current.owned.includes(paint)
    const equipped = current.equipped === paint
    const affordable = cost !== undefined && ledger.inventory[paint] >= cost
    const action = createMenuAction('', `paint-${car}-${paint}`, () => select(car, paint))
    action.classList.add('garage-paint-choice')
    action.dataset.paintRarity = rarity ?? 'Legacy'
    action.style.setProperty('--paint-swatch', entry.swatch)
    action.append(createSprayCanIcon(paint), element('strong', 'garage-paint-name', entry.label),
      element('span', 'garage-paint-rarity', rarity ? `${rarity} · ${rate}%` : 'Legacy'),
      element('span', 'garage-paint-count', owned ? 'Owned' : `${ledger.inventory[paint]}/${cost} cans`),
      element('span', 'garage-paint-state', equipped ? 'Equipped' : owned ? 'Equip' : affordable ? 'Unlock & equip' : 'Locked'))
    action.setAttribute('aria-label', `${entry.label}, ${rarity ? `${rarity}, ${rate}% per car` : 'Legacy'}, ${equipped ? 'equipped' : owned ? 'equip' : `${ledger.inventory[paint]} of ${cost} matching cans, ${affordable ? 'unlock and equip' : 'locked'}`}`)
    action.setAttribute('aria-pressed', String(equipped))
    action.disabled = Boolean(snapshot.readOnly) || equipped || (!owned && !affordable)
    grid.append(action)
  }
  content.append(grid)
  return content
}
