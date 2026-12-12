import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { isPaintColor, PAINT_COLORS, PAINT_IDS, type PaintColor } from '@/domain/progression/carPaint'
import { VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { createUiSurface, element } from '@/ui/dom'
import './playerGarage.css'

type PlayerPaint = { owned: readonly PaintColor[]; equipped: string }

/** Read-only presentation of the authoritative admin player progress response. */
export function playerGarage(progress: Record<string, unknown>): HTMLElement {
  const root = element('div', 'admin-player-garage')
  const inventory = record(progress.inventory)

  const garage = record(progress.paintGarage)
  if (garage) {
    const cars = CAR_IDS.filter(car => record(garage[car]) !== undefined)
    if (cars.length) {
      const section = createUiSurface('section', 'admin-player-garage__section', 'dense')
      section.append(element('h3', 'admin-player-garage__heading', 'Paint garage'))
      const grid = element('div', 'admin-player-garage__cars')
      for (const car of cars) {
        const paint = readCarPaint(garage[car])
        if (paint) grid.append(carCard(car, paint, inventory))
      }
      if (grid.childElementCount) { section.append(grid); root.append(section) }
    }
  }

  if (inventory) appendInventory(root, inventory)
  appendSkin(root, progress.vintageSkin)
  if (!root.childElementCount) root.append(element('p', 'admin-muted', 'No garage data available.'))
  return root
}

function appendInventory(root: HTMLElement, inventory: Record<string, unknown>): void {
  const items = Array.isArray(inventory.items) ? inventory.items : []
  const section = createUiSurface('section', 'admin-player-garage__section', 'dense')
  const heading = element('div', 'admin-player-garage__inventory-heading')
  heading.append(element('h3', 'admin-player-garage__heading', 'Paint inventory'))
  const balance = typeof inventory.balance === 'number' && Number.isFinite(inventory.balance) ? inventory.balance : 0
  heading.append(element('span', 'admin-player-garage__total', `Total · ${balance} cans`))
  section.append(heading)
  const paints = element('ul', 'admin-player-garage__inventory')
  for (const item of items) {
    const row = record(item)
    if (!row || typeof row.color !== 'string' || !PAINT_IDS.includes(row.color as PaintColor) || typeof row.quantity !== 'number' || row.quantity < 1) continue
    const color = row.color as PaintColor
    const entry = PAINT_COLORS[color]
    const tile = element('li', 'admin-player-garage__paint')
    const swatch = element('span', 'admin-player-garage__swatch')
    swatch.style.setProperty('--paint-swatch', entry.swatch)
    swatch.setAttribute('aria-hidden', 'true')
    tile.append(swatch, element('span', 'admin-player-garage__paint-name', `${typeof row.label === 'string' ? row.label : entry.label} · ${row.quantity}`))
    paints.append(tile)
  }
  if (!paints.childElementCount) paints.append(element('li', 'admin-player-garage__empty', 'No paint cans'))
  section.append(paints)
  root.append(section)
}

function carCard(car: CarId, paint: PlayerPaint, inventory: Record<string, unknown> | undefined): HTMLElement {
  const card = createUiSurface('article', 'admin-player-garage__car', 'dense')
  const art = createUiSurface('div', 'admin-player-garage__art', 'artwork')
  const image = element('img', 'admin-player-garage__vehicle')
  const finish = paint.equipped
  if (isPaintColor(finish)) {
    image.addEventListener('load', () => {
      const canvas = createPaintedVehicleBitmap(image, car, finish)
      canvas.className = image.className
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', image.alt + ' · ' + paintName(finish))
      image.replaceWith(canvas)
    }, { once: true })
  }
  image.src = vehicleBitmapUrl(car)
  image.alt = `${car[0]?.toUpperCase()}${car.slice(1)} car`
  image.loading = 'lazy'
  art.append(image)
  const content = element('div', 'admin-player-garage__car-content')
  content.append(element('h4', 'admin-player-garage__car-name', `${car[0]?.toUpperCase()}${car.slice(1)} car`))
  const equipped = paint.equipped === 'factory' ? 'Factory finish' : paintName(paint.equipped)
  content.append(element('p', 'admin-player-garage__equipped', `Equipped · ${equipped}`))
  const finishes = element('ul', 'admin-player-garage__finishes')
  for (const color of paint.owned) {
    const row = element('li', 'admin-player-garage__finish')
    const dot = element('span', 'admin-player-garage__swatch')
    dot.style.setProperty('--paint-swatch', PAINT_COLORS[color].swatch)
    dot.setAttribute('aria-hidden', 'true')
    const isEquipped = paint.equipped === color
    const qty = inventoryQuantity(inventory, color)
    row.append(dot, element('span', '', `${paintName(color)} · Owned${qty === undefined ? '' : ` · ${qty} cans`}`))
    if (isEquipped) row.append(element('span', 'admin-player-garage__tag', 'Equipped'))
    finishes.append(row)
  }
  if (!finishes.childElementCount) finishes.append(element('li', 'admin-player-garage__empty', 'No owned finishes'))
  content.append(finishes)
  card.append(art, content)
  card.dataset.car = car
  return card
}

function appendSkin(root: HTMLElement, value: unknown): void {
  if (value !== 'owned' && value !== 'equipped') return
  const skin = createUiSurface('article', 'admin-player-garage__skin', 'dense')
  skin.dataset.skinId = VINTAGE_SKIN_ID
  const art = createUiSurface('div', 'admin-player-garage__art admin-player-garage__art--skin', 'artwork')
  const image = element('img', 'admin-player-garage__vehicle')
  image.src = vehicleBitmapUrl('yellow', true)
  image.alt = 'Vintage 1920 yellow car skin'
  image.loading = 'lazy'
  art.append(image)
  const info = element('div')
  info.append(element('p', 'admin-player-garage__eyebrow', 'VEHICLE SKIN'), element('h4', 'admin-player-garage__car-name', 'Vintage 1920'))
  info.append(element('span', 'admin-player-garage__tag', value === 'equipped' ? 'Equipped' : 'Owned'))
  skin.append(art, info)
  root.append(skin)
}

function readCarPaint(value: unknown): PlayerPaint | undefined {
  const data = record(value)
  if (!data || !Array.isArray(data.owned) || !data.owned.every(color => typeof color === 'string' && PAINT_IDS.includes(color as PaintColor)) || typeof data.equipped !== 'string') return undefined
  return { owned: data.owned as PaintColor[], equipped: data.equipped }
}

function inventoryQuantity(inventory: Record<string, unknown> | undefined, color: PaintColor): number | undefined {
  const items = inventory && Array.isArray(inventory.items) ? inventory.items : []
  const entry = items.map(record).find(item => item?.color === color)
  return typeof entry?.quantity === 'number' && entry.quantity >= 0 ? entry.quantity : undefined
}

function paintName(value: string): string {
  return PAINT_IDS.includes(value as PaintColor) ? PAINT_COLORS[value as PaintColor].label : value
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
