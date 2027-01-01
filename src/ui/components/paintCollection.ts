import { CAR_IDS, type CarId } from '@/domain/model'
import { CAR_PALETTE, featuredPaintCar, getCarPaint, PAINT_COLORS, PAINT_IDS, paintDropRate, paintRarity, paintUnlockCost, eligiblePaintConversionTarget, maxPaintConversionBatches, PAINT_CONVERSION_COST, type PaintColor } from '@/domain/progression/carPaint'
import type { QuestLedger } from '@/domain/progression/quests'
import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createPaintQuantity } from '@/ui/components/paintQuantity'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { button, createUiSurface, element } from '@/ui/dom'

export type ConvertPaint = (car: CarId, color: PaintColor, batches: number) => void

/** Shared inventory; only My Paints supplies a conversion action. */
export function createPaintCollection(ledger: QuestLedger, convert?: ConvertPaint, featured: CarId | null = featuredPaintCar(ledger.weekly.id)): HTMLElement {
  const section = createUiSurface('section', 'paint-collection', 'dense')
  section.setAttribute('aria-label', 'Paint collection')
  let unlocked = 0
  const groups: HTMLElement[] = []
  const conversion = convert ? createConversionSelection(ledger, convert) : undefined
  for (const car of CAR_IDS) {
    const group = createUiSurface('section', 'paint-collection-car')
    const label = vehicleBodyLabel(car)
    group.dataset.paintCar = car
    group.setAttribute('aria-label', label)
    const heading = element('h4', 'paint-collection-heading')
    const artwork = element('img', 'paint-collection-car-art')
    artwork.src = vehicleBitmapUrl(car)
    artwork.alt = ''
    heading.append(artwork, element('span', 'paint-collection-car-name', label))
    if (car === featured) heading.append(element('span', 'paint-collection-featured', '★ Featured this week'))
    group.append(heading)
    const grid = element('div', 'paint-collection-grid')
    for (const color of CAR_PALETTE[car]) {
      const owned = getCarPaint(ledger.paintGarage, car).owned.includes(color)
      if (owned) unlocked++
      const target = eligiblePaintConversionTarget(ledger.paintGarage, ledger.inventory, car, color)
      const select = conversion && target
        ? () => conversion.select(group, car, color, target) : undefined
      grid.append(createPaintCollectionTile(ledger, car, color, { featured, owned, select }))
    }
    group.append(grid)
    groups.push(group)
  }
  section.append(element('h3', 'paint-collection-heading', `${unlocked}/${PAINT_IDS.length} colors unlocked`),
    element('p', 'modal-subtitle', 'Daily rewards: all cars. Weekly rewards: featured car only. Odds shown per car.'))
  if (featured === null) section.append(element('p', 'modal-subtitle', 'Weekly paint odds unavailable. Refresh cloud inventory.'))
  if (convert) section.append(element('p', 'modal-subtitle', `Choose an unlocked paint. Every ${PAINT_CONVERSION_COST} spare cans give you 1 can of the next rarity.`))
  section.append(...groups)
  return section
}


function createPaintCollectionTile(ledger: QuestLedger, car: typeof CAR_IDS[number], color: typeof PAINT_IDS[number], { featured, owned, select }: {
  featured: CarId | null
  owned: boolean
  select?: (() => void) | undefined
}): HTMLElement {
  const entry = PAINT_COLORS[color]
  const cost = paintUnlockCost(car, color)
  if (cost === undefined) throw new Error('Missing paint unlock cost')
  const count = ledger.inventory[color]
  const item = select ? button('', `paint-convert-select-${color}`, select, 'paint-collection-item')
    : createUiSurface('div', 'paint-collection-item', 'dense')
  if (select) {
    item.setAttribute('aria-label', `${entry.label}, ${count} cans, conversion available`)
    item.setAttribute('aria-pressed', 'false')
  }
  item.dataset.paintColor = color
  item.dataset.paintRarity = paintRarity(car, color) ?? 'Legacy'
  item.style.setProperty('--paint-swatch', entry.swatch)
  item.dataset.paintState = owned ? 'owned' : count >= cost ? 'available' : 'locked'
  const rate = featured === null ? undefined : paintDropRate(car, color, featured)
  item.append(createSprayCanIcon(color), element('strong', undefined, entry.label),
    element('span', 'paint-collection-rarity', `${paintRarity(car, color)}${rate === undefined ? '' : ` · ${rate}%`}`))
  if (owned) {
    item.append(element('span', 'paint-collection-count', `${count} ${count === 1 ? 'can' : 'cans'}`),
      element('span', 'paint-collection-owned', '✓ Unlocked'))
  } else {
    const meter = element('progress', 'paint-collection-progress')
    meter.max = cost
    meter.value = Math.min(count, cost)
    meter.setAttribute('aria-label', `${entry.label} matching cans`)
    item.append(element('span', 'paint-collection-count', `${count}/${cost}`), meter)
    if (count >= cost) item.append(element('span', 'paint-collection-owned', 'Ready to unlock'))
  }
  if (select) item.append(element('span', 'paint-convert-link', 'Convert ›'))
  return item
}

function conversionPicker(color: PaintColor, target: PaintColor, available: number) {
  const maximum = maxPaintConversionBatches(available)
  const preview = element('output', 'paint-convert-preview')
  const exchange = element('strong')
  const remainder = element('small', 'paint-convert-remainder')
  preview.append(exchange, remainder)
  const source = PAINT_COLORS[color].label
  const describeConversion = (count: number) => `${count * PAINT_CONVERSION_COST} ${source} cans → ${count} ${PAINT_COLORS[target].label} ${count === 1 ? 'can' : 'cans'}`
  let batches = 1
  const change = (count: number) => {
    batches = count
    const left = available - count * PAINT_CONVERSION_COST
    exchange.textContent = describeConversion(count)
    remainder.textContent = `${left} ${source} ${left === 1 ? 'can' : 'cans'} left`
  }
  const controls = createPaintQuantity({
    action: 'paint-convert', label: 'Paint conversion quantity', min: 1, max: maximum, value: batches,
    stepLabel: String(PAINT_CONVERSION_COST), format: describeConversion, change,
  })
  return { preview, controls: maximum > 1 ? [controls] : [], batches: () => batches }
}

/** One selection and one explicit confirmation within the existing collection. */
function createConversionSelection(ledger: QuestLedger, convert: ConvertPaint) {
  const panel = createUiSurface('section', 'paint-convert-panel')
  let selected: HTMLButtonElement | null = null
  function clear() {
    panel.remove()
    selected?.setAttribute('aria-pressed', 'false')
    selected = null
  }
  return {
    select(group: HTMLElement, car: CarId, color: PaintColor, target: PaintColor) {
      clear()
      selected = group.querySelector<HTMLButtonElement>(`[data-action="paint-convert-select-${color}"]`)
      selected?.setAttribute('aria-pressed', 'true')
      const picker = conversionPicker(color, target, ledger.inventory[color])
      const start = button('Convert', 'paint-convert-open', () => {
        const batches = picker.batches()
        const no = button('No', 'paint-convert-no', () => { const focus = selected; clear(); focus?.focus() })
        const yes = button('Yes', 'paint-convert-yes', () => {
          yes.disabled = true
          clear()
          convert(car, color, batches)
        }, 'button button-primary')
        panel.replaceChildren(element('strong', undefined, 'Are you sure?'), picker.preview, no, yes)
        no.focus({ preventScroll: true })
        panel.scrollIntoView?.({ block: 'nearest' })
      }, 'button button-primary')
      panel.replaceChildren(picker.preview, ...picker.controls, start)
      group.append(panel)
      start.focus({ preventScroll: true })
      panel.scrollIntoView?.({ block: 'nearest' })
    },
  }
}
