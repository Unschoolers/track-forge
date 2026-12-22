import { CAR_PALETTE, getCarPaint, PAINT_COLORS, paintDropRate, paintRarity, paintUnlockCost, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { CarId } from '@/domain/model'
import { questFeaturedPaintCar, type QuestSnapshot } from '@/application/progression/questService'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createMenuAction } from '@/ui/menu/menuControls'
import { element } from '@/ui/dom'

const SYNCING = 'Synchronizing cloud inventory…'

export function createGaragePaintPanel(car: CarId, snapshot: QuestSnapshot | undefined,
  select: ((car: CarId, paint: PaintChoice) => void) | undefined, fixedBody = false): HTMLElement {
  const content = element('div', 'garage-paint-choices')
  content.append(element('strong', 'garage-body-color-title', 'Body color'))
  if (!snapshot || !select) {
    content.append(element('p', 'modal-subtitle', 'Paint inventory is unavailable on this device.'))
    return content
  }
  appendPaintPanelInventory(content, car, snapshot, select, fixedBody)
  return content
}

function appendPaintPanelInventory(
  content: HTMLElement,
  car: CarId,
  snapshot: QuestSnapshot,
  select: (car: CarId, paint: PaintChoice) => void,
  fixedBody: boolean,
): void {
  const { ledger, error } = snapshot
  if (snapshot.unavailable) {
    content.append(element('p', 'garage-error', error ?? 'Cloud inventory is unavailable.'))
    return
  }
  const featured = questFeaturedPaintCar(snapshot)
  const current = getCarPaint(ledger.paintGarage, car)
  const meta = element('div', 'garage-paint-meta')
  const equippedLabel = fixedBody ? 'Fixed artwork' : current.equipped === 'factory' ? 'Factory' : PAINT_COLORS[current.equipped].label
  const rarity = fixedBody || current.equipped === 'factory' ? undefined : paintRarity(car, current.equipped)
  const equippedStatus = element('span', 'garage-paint-equipped', rarity ? `${equippedLabel} · ${rarity}` : equippedLabel)
  equippedStatus.setAttribute('aria-label', `Current body color: ${equippedLabel}`)
  equippedStatus.style.setProperty('--paint-swatch', fixedBody || current.equipped === 'factory' ? '#d3e3f1' : PAINT_COLORS[current.equipped].swatch)
  const syncing = snapshot.source === 'cloud' && snapshot.readOnly && error === SYNCING
  const wallet = element('span', 'garage-paint-wallet', inventoryLabel(snapshot, Boolean(syncing)))
  wallet.setAttribute('role', 'status')
  content.append(equippedStatus)
  if (car === featured) {
    const featuredLabel = element('span', 'garage-paint-featured', '★ Featured')
    featuredLabel.title = 'Weekly rewards are for this car.'
    meta.append(featuredLabel)
  }
  meta.append(wallet)
  content.append(meta)
  if (featured === null) content.append(element('p', 'modal-subtitle', 'Weekly paint odds unavailable. Refresh cloud inventory.'))
  if (error && !syncing) {
    const message = element('p', 'garage-error', error)
    message.setAttribute('role', 'alert')
    content.append(message)
  }
  const grid = element('div', 'garage-paint-grid')
  for (const paint of new Set<PaintColor>([...CAR_PALETTE[car], ...current.owned])) {
    grid.append(paintChoice(car, paint, snapshot, select))
  }
  content.append(grid)
}

function paintOddsLabel(rarity: string | undefined, rate: number | undefined, accessible = false): string {
  if (!rarity) return 'Legacy'
  if (rate === undefined) return rarity
  return accessible ? `${rarity}, ${rate}% per car` : `${rarity} · ${rate}%`
}

function paintChoice(car: CarId, paint: PaintColor, snapshot: QuestSnapshot,
  select: (car: CarId, paint: PaintChoice) => void): HTMLButtonElement {
  const { ledger } = snapshot
  const current = getCarPaint(ledger.paintGarage, car)
  const featured = questFeaturedPaintCar(snapshot)
  const entry = PAINT_COLORS[paint]
  const rarity = paintRarity(car, paint)
  const rate = featured === null ? undefined : paintDropRate(car, paint, featured)
  const cost = paintUnlockCost(car, paint)
  const owned = current.owned.includes(paint)
  const equipped = current.equipped === paint
  const affordable = cost !== undefined && ledger.inventory[paint] >= cost
  const action = createMenuAction('', `paint-${car}-${paint}`, () => select(car, equipped ? 'factory' : paint))
  action.classList.add('garage-paint-choice')
  action.dataset.paintRarity = rarity ?? 'Legacy'
  action.style.setProperty('--paint-swatch', entry.swatch)
  action.dataset.paintState = equipped ? 'equipped' : owned ? 'owned' : affordable ? 'available' : 'locked'
  appendPaintChoiceArtwork(action, paint, entry.label, rarity, rate)
  appendPaintChoiceAvailability(action, ledger.inventory[paint], cost, owned)
  action.append(element('span', 'garage-paint-state', paintStateLabel(equipped, owned, affordable)))
  action.setAttribute('aria-label', paintAccessibleLabel({
    label: entry.label, rarity, rate, equipped, owned, inventory: ledger.inventory[paint], cost, affordable,
  }))
  action.setAttribute('aria-pressed', String(equipped))
  action.disabled = Boolean(snapshot.readOnly) || (!equipped && !owned && !affordable)
  return action
}

function appendPaintChoiceArtwork(action: HTMLButtonElement, paint: PaintColor, label: string, rarity: string | undefined, rate: number | undefined): void {
  action.append(createSprayCanIcon(paint), element('strong', 'garage-paint-name', label),
    element('span', 'garage-paint-rarity', paintOddsLabel(rarity, rate)))
}

function appendPaintChoiceAvailability(action: HTMLButtonElement, inventory: number, cost: number | undefined, owned: boolean): void {
  if (owned) return
  action.append(element('span', 'garage-paint-count', `${inventory}/${cost} cans`))
  if (cost === undefined) return
  const meter = element('progress', 'garage-paint-progress')
  meter.max = cost
  meter.value = Math.min(inventory, cost)
  meter.setAttribute('aria-hidden', 'true')
  action.append(meter)
}

function paintStateLabel(equipped: boolean, owned: boolean, affordable: boolean): string {
  if (equipped) return '✓ Equipped · Tap to remove'
  if (owned) return 'Owned · Equip'
  return affordable ? 'Unlock & equip' : 'Locked'
}

interface PaintLabelDetails {
  readonly label: string
  readonly rarity: string | undefined
  readonly rate: number | undefined
  readonly equipped: boolean
  readonly owned: boolean
  readonly inventory: number
  readonly cost: number | undefined
  readonly affordable: boolean
}

function paintAccessibleLabel(details: PaintLabelDetails): string {
  const { label, rarity, rate, equipped, owned, inventory, cost, affordable } = details
  const action = equipped ? 'equipped, tap to restore factory color' : owned ? 'equip' :
    `${inventory} of ${cost} matching cans, ${affordable ? 'unlock and equip' : 'locked'}`
  return `${label}, ${paintOddsLabel(rarity, rate, true)}, ${action}`
}

function inventoryLabel(snapshot: QuestSnapshot, syncing: boolean): string {
  if (syncing) return 'Syncing…'
  if (snapshot.source !== 'cloud') return 'Device inventory'
  return snapshot.error || snapshot.readOnly ? 'Cloud inventory' : 'Cloud · Synced'
}
