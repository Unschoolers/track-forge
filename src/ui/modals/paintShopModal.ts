import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { CAR_PALETTE, getCarPaint, PAINT_COLORS, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { QuestSnapshot } from '@/application/progression/questService'
import { getVehicleBitmap, vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'

export function createPaintShopModal(snapshot: QuestSnapshot, select: (car: CarId, paint: PaintChoice) => void, close: () => void): HTMLElement {
  const { ledger, error } = snapshot
  const frame = createModalFrame('Paint shop', `${ledger.balance} spray paint cans · Cosmetic only`, close, 'paint-shop-modal')
  if (error) {
    const message = element('p', 'modal-subtitle', error)
    message.setAttribute('role', 'alert')
    frame.body.append(message)
  }
  frame.body.append(element('p', 'modal-subtitle', 'Collect 100 matching cans to unlock a color for its car. Owned paints equip for free.'))
  for (const car of CAR_IDS) {
    const current = getCarPaint(ledger.paintGarage, car)
    const section = element('section', 'paint-shop-car')
    section.append(element('h3', 'setup-label', CAR_SPECS[car].name))
    const bitmap = getVehicleBitmap(car)
    if (bitmap && current.equipped !== 'factory') {
      const preview = createPaintedVehicleBitmap(bitmap, car, current.equipped)
      preview.classList.add('paint-shop-preview')
      preview.setAttribute('role', 'img')
      preview.setAttribute('aria-label', `${CAR_SPECS[car].name} in ${current.equipped}`)
      section.append(preview)
    } else {
      const preview = element('img', 'paint-shop-preview')
      preview.src = vehicleBitmapUrl(car)
      preview.alt = CAR_SPECS[car].name
      section.append(preview)
    }
    const choices = element('div', 'paint-shop-choices')
    const factory = createMenuAction(current.equipped === 'factory' ? 'Factory · Equipped' : 'Factory · Equip', `paint-${car}-factory`, () => select(car, 'factory'))
    factory.disabled = current.equipped === 'factory' || error !== null
    choices.append(factory)
    for (const paint of new Set<PaintColor>([...CAR_PALETTE[car], ...current.owned])) {
      const entry = PAINT_COLORS[paint]
      const owned = current.owned.includes(paint)
      const equipped = current.equipped === paint
      const action = createMenuAction(`${entry.label} · ${equipped ? 'Equipped' : owned ? 'Equip' : `${ledger.inventory[paint]}/${entry.cost} cans`}`,
        `paint-${car}-${paint}`, () => select(car, paint))
      action.prepend(createSprayCanIcon(paint))
      action.style.setProperty('--paint-swatch', entry.swatch)
      action.classList.add('paint-shop-choice')
      action.setAttribute('aria-pressed', String(equipped))
      action.disabled = equipped || (!owned && ledger.inventory[paint] < entry.cost)
      choices.append(action)
    }
    section.append(choices)
    frame.body.append(section)
  }
  return frame.overlay
}
