import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { FACTORY_PAINT, isPaintColor, PAINT_COLORS, PAINT_IDS, type PaintColor } from '@/domain/progression/carPaint'
import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import { decodeShopWallet, type ShopWallet } from '@/domain/progression/shopWallet'
import { VINTAGE_SKIN_ID, MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, VEHICLE_SKINS, type BundledVehicleSkinId } from '@/domain/progression/vehicleSkins'
import { vehicleBitmapUrl, SEASONAL_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import { SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'
import { createUiSurface, element } from '@/ui/dom'
import './playerGarage.css'
import { playerRecord as record } from './playerData'

type PlayerPaint = { owned: readonly PaintColor[]; equipped: string }

/** Read-only presentation of the authoritative admin player progress response. */
export function playerGarage(progress: Record<string, unknown>): HTMLElement {
  const root = element('div', 'admin-player-garage')
  const inventory = record(progress.inventory)

  const garage = record(progress.paintGarage)
  const wallet = decodeShopWallet(progress.shop)
  if (!wallet) throw new Error('Invalid Shop ownership snapshot.')
  if (garage || wallet.owned.length) {
    const grid = element('div', 'admin-player-garage__cars')
    for (const car of CAR_IDS) {
      const paint = readCarPaint(garage?.[car]) ?? (wallet.owned.some(item => item.car === car) ? FACTORY_PAINT : undefined)
      if (paint) grid.append(carCard(car, paint, inventory, wallet))
    }
    if (grid.childElementCount) {
      const section = createUiSurface('section', 'admin-player-garage__section', 'dense')
      section.append(element('h3', 'admin-player-garage__heading', 'Paint garage'), grid)
      root.append(section)
    }
  }
  if (inventory) appendInventory(root, inventory)
  appendSkin(root, progress.vintageSkin, VINTAGE_SKIN_ID)
  appendSkin(root, progress.monsterTruckSkin, MONSTER_TRUCK_SKIN_ID)
  appendSkin(root, progress.sleighSkin, SLEIGH_SKIN_ID)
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

function carCard(car: CarId, paint: PlayerPaint, inventory: Record<string, unknown> | undefined, wallet: ShopWallet): HTMLElement {
  const card = createUiSurface('article', 'admin-player-garage__car', 'dense')
  const art = createUiSurface('div', 'admin-player-garage__art', 'artwork')
  const image = element('img', 'admin-player-garage__vehicle')
  const equippedPaint = isPaintColor(paint.equipped) ? paint.equipped : 'factory'
  const appearance = equippedShopAppearance({ car, garage: { [car]: { owned: paint.owned, equipped: equippedPaint } }, wallet })
  const finish = appearance.finish === 'matte' ? 'Matte' : SHOP_ITEM_DETAILS[appearance.finish].label
  const equipped = paint.equipped === 'factory' ? 'Factory paint' : paintName(paint.equipped)
  if (appearance.paint !== 'factory' || appearance.finish !== 'matte') {
    image.addEventListener('load', () => {
      const canvas = createPaintedVehicleBitmap(image, appearance)
      canvas.className = image.className
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', `${image.alt} · ${equipped} · ${finish}`)
      image.replaceWith(canvas)
    }, { once: true })
  }
  image.src = vehicleBitmapUrl(car)
  image.alt = `${car[0]?.toUpperCase()}${car.slice(1)} car`
  image.loading = 'lazy'
  art.append(image)
  const content = element('div', 'admin-player-garage__car-content')
  content.append(element('h4', 'admin-player-garage__car-name', `${car[0]?.toUpperCase()}${car.slice(1)} car`))
  content.append(element('p', 'admin-player-garage__equipped', `Equipped paint · ${equipped}`),
    element('p', 'admin-player-garage__equipped', `Equipped finish · ${finish}`))
  const ownedPaints = element('ul', 'admin-player-garage__finishes')
  for (const color of paint.owned) {
    const row = element('li', 'admin-player-garage__finish')
    const dot = element('span', 'admin-player-garage__swatch')
    dot.style.setProperty('--paint-swatch', PAINT_COLORS[color].swatch)
    dot.setAttribute('aria-hidden', 'true')
    const isEquipped = paint.equipped === color
    const qty = inventoryQuantity(inventory, color)
    row.append(dot, element('span', '', `${paintName(color)} · Owned${qty === undefined ? '' : ` · ${qty} cans`}`))
    if (isEquipped) row.append(element('span', 'admin-player-garage__tag', 'Equipped'))
    ownedPaints.append(row)
  }
  if (!ownedPaints.childElementCount) ownedPaints.append(element('li', 'admin-player-garage__empty', 'No owned paints'))
  const inventoryDetails = element('details', 'admin-car-paints')
  inventoryDetails.append(element('summary', '', `Owned paints · ${paint.owned.length}`), ownedPaints)
  content.append(inventoryDetails)
  card.append(art, content)
  card.dataset.car = car
  return card
}

function appendSkin(root: HTMLElement, value: unknown, id: BundledVehicleSkinId): void {
  if (value !== 'owned' && value !== 'equipped') return
  const skin = createUiSurface('article', 'admin-player-garage__skin', 'dense')
  skin.dataset.skinId = id
  const art = createUiSurface('div', 'admin-player-garage__art admin-player-garage__art--skin', 'artwork')
  const image = element('img', 'admin-player-garage__vehicle')
  image.src = SEASONAL_VEHICLE_ART[id].url
  image.alt = `${VEHICLE_SKINS[id].label} ${VEHICLE_SKINS[id].car} car skin`
  image.loading = 'lazy'
  art.append(image)
  const info = element('div')
  info.append(element('p', 'admin-player-garage__eyebrow', 'VEHICLE SKIN'), element('h4', 'admin-player-garage__car-name', VEHICLE_SKINS[id].label))
  info.append(element('span', 'admin-player-garage__tag', value === 'equipped' ? 'Equipped' : 'Owned'))
  skin.append(art, info)
  root.append(skin)
}

export function readCarPaint(value: unknown): PlayerPaint | undefined {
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

