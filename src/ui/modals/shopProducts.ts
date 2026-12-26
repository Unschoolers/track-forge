import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import { CAR_SPECS } from '@/domain/config'
import { CAR_IDS, type CarId } from '@/domain/model'
import { effectPalette, resolveShopAppearance, shopAppearanceWithTrial, type ShopAppearance } from '@/domain/progression/shopAppearance'
import { isShopFinish, isShopEffect, SHOP_PREVIEW_ITEMS, type ShopItemId, type ShopKey } from '@/domain/progression/shopCatalog'
import { resolveOffer, type ShopOffer } from '@/domain/progression/shopOffers'
import { ownsShopItem, type ShopEquipment } from '@/domain/progression/shopWallet'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { SLEIGH_SKIN_ID, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { getVehicleBodyBitmap, vehicleBitmapUrl, vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { canApplyVehicleFinish, createShopVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import { createShopColorChoices, SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'
import { needsStudioArt } from '@/ui/components/vehicleSkinPreview'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { shopNow } from './shopCheckout'
import type { ShopStorefrontModel } from './shopStorefrontModel'

export type ShopCategory = 'finishes' | 'effects'
const categoryNames = { finishes: 'Finishes', effects: 'Effects' } as const

export function shopCategoryFor(item: ShopItemId | undefined): ShopCategory {
  return isShopEffect(item) ? 'effects' : 'finishes'
}

interface ShopCatalogSelection {
  readonly car: CarId
  readonly item: ShopItemId | undefined
  readonly category: ShopCategory | undefined
}

interface Product {
  readonly key: ShopKey
  readonly owned: boolean
  readonly offer: ShopOffer | null
}

interface CatalogActions {
  selectCar(car: CarId): void
  selectCategory(category: ShopCategory): void
  selectItem(item: ShopItemId): void
}

export function createShopCatalog(model: ShopStorefrontModel, selection: ShopCatalogSelection, actions: CatalogActions) {
  const content = createUiSurface('section', 'shop-catalog', 'dense')
  content.setAttribute('aria-label', 'Shop catalog')
  const carPicker = createUiSurface('nav', 'shop-car-picker')
  carPicker.setAttribute('aria-label', 'Shop car')
  for (const car of CAR_IDS) {
    const control = pressedAction(CAR_SPECS[car].name, `shop-car-${car}`, selection.car === car, () => actions.selectCar(car))
    const picture = element('img', 'shop-car-thumbnail')
    picture.src = vehicleBitmapUrl(car)
    picture.alt = ''
    picture.draggable = false
    control.prepend(picture)
    carPicker.append(control)
  }
  const categories = createUiSurface('nav', 'shop-category-picker')
  categories.setAttribute('aria-label', 'Shop categories')
  for (const [category, name] of Object.entries(categoryNames) as [ShopCategory, string][]) {
    categories.append(pressedAction(name, `shop-category-${category}`, (selection.category ?? 'finishes') === category, () => actions.selectCategory(category)))
  }
  content.append(categories)
  const products = carProducts(model, selection)
  const featured = products.filter(product => product.offer?.featured && !product.owned)
  const remaining = products.filter(product => !featured.includes(product))
  if (products.length) content.append(productGroup([...featured, ...remaining], selection, actions.selectItem))
  if (!products.length && !model.unavailable) content.append(element('p', 'shop-note', 'No offers in this category for this car.'))
  return { carPicker, catalog: content }
}

export function shopCarPreview(car: CarId): HTMLElement {
  const panel = createUiSurface('section', 'shop-selected-product', 'dense')
  const art = createUiSurface('div', 'shop-vehicle-art', 'artwork')
  art.append(previewArtwork(car, undefined, undefined))
  panel.append(art)
  return panel
}

function carProducts(model: ShopStorefrontModel, { car, category }: ShopCatalogSelection): Product[] {
  const now = shopNow(model)
  return SHOP_PREVIEW_ITEMS.flatMap(item => {
    if (category && category !== shopCategoryFor(item)) return []
    const key = { car, item }
    const owned = ownsShopItem(model.wallet, key)
    const offer = resolveOffer(model.config, key, now)
    return offer || owned ? [{ key, owned, offer }] : []
  })
}

export function catalogSelection(model: ShopStorefrontModel, selection: ShopCatalogSelection): ShopItemId | undefined {
  const products = carProducts(model, selection)
  if (products.some(product => product.key.item === selection.item)) return selection.item
  if (model.unavailable && selection.item) return selection.item
  const featured = products.find(product => product.offer?.featured && !product.owned)
  return (featured ?? products[0])?.key.item
}

function productGroup(products: readonly Product[], selection: ShopCatalogSelection, select: CatalogActions['selectItem']): HTMLElement {
  const section = createUiSurface('section', 'shop-product-group')
  section.setAttribute('aria-label', 'Shop items')
  for (const product of products) section.append(productChoice(product, selection.item, select))
  return section
}

function productChoice({ key: { item }, owned, offer }: Product, selected: ShopItemId | undefined, select: CatalogActions['selectItem']): HTMLElement {
  const control = pressedAction('', `shop-item-${item}`, selected === item, () => select(item))
  const label = SHOP_ITEM_DETAILS[item].label
  const promoted = Boolean(offer?.featured && !owned)
  const price = owned ? 'Owned' : `${offer?.price} coins`
  control.classList.add('shop-item-card')
  control.dataset.cosmetic = item
  control.setAttribute('aria-label', `${label}, ${price}${promoted ? ', Featured' : ''}`)
  const sample = element('span', 'shop-item-sample')
  sample.setAttribute('aria-hidden', 'true')
  control.append(sample, element('strong', 'shop-product-name', label))
  if (owned) control.append(element('span', 'shop-item-status', 'Owned'))
  if (promoted) {
    const badge = element('span', 'shop-feature-star', '★')
    badge.setAttribute('aria-hidden', 'true')
    control.append(badge)
  }
  return control
}

function pressedAction(label: string, action: string, pressed: boolean, run: () => void): HTMLButtonElement {
  const button = createMenuAction(label, action, run)
  button.classList.add('shop-choice')
  button.setAttribute('aria-pressed', String(pressed))
  return button
}

export function selectedShopProduct(model: ShopStorefrontModel, key: ShopKey, chosen: PaintColor | undefined) {
  const garage = model.ledger.paintGarage
  const colors = effectPalette(garage)
  const equipment = model.wallet.equipped[key.car] ?? {}
  const requested = chosen ?? (isShopEffect(key.item) ? equipment[key.item] : undefined)
  const color = requested && colors.includes(requested) ? requested : colors[0]
  const skin = model.skinForCar?.(key.car)
  const appearance = resolveShopAppearance({ ...key, garage, skin, color })
  const owned = ownsShopItem(model.wallet, key)
  const offer = resolveOffer(model.config, key, shopNow(model))
  return { key, colors, color, skin, appearance, owned, offer, equipment }
}

export type SelectedShopProduct = ReturnType<typeof selectedShopProduct>

export function alreadyEquipped({ key: { item }, equipment, color }: SelectedShopProduct): boolean {
  return isShopFinish(item) ? equipment.finish === item : Boolean(color && equipment[item] === color)
}

export function equipmentForProduct(product: SelectedShopProduct): ShopEquipment {
  const { key: { item }, color } = product
  const equipment = { ...product.equipment }
  const remove = alreadyEquipped(product)
  if (isShopFinish(item)) {
    if (remove) delete equipment.finish
    else equipment.finish = item
  } else if (remove) delete equipment[item]
  else if (color) equipment[item] = color
  return equipment
}

interface ProductActions {
  selectColor(color: PaintColor): void
  checkout(): void
  equip(): void
  drive(): void
}

function equipmentAction(product: SelectedShopProduct, busy: boolean, onEquip: () => void) {
  const { key, equipment, color } = product
  const recolor = isShopEffect(key.item) && equipment[key.item]
  const label = alreadyEquipped(product) ? 'Remove' : recolor ? 'Change color' : 'Equip'
  const equip = createMenuAction(label, 'shop-equip', onEquip, 'primary')
  equip.disabled = busy || (isShopEffect(key.item) && !color)
  return equip
}

export function createShopProduct(model: ShopStorefrontModel, product: SelectedShopProduct, busy: boolean, actions: ProductActions) {
  const { key, colors, color, offer } = product
  const preview = createUiSurface('section', 'shop-selected-product', 'dense')
  preview.setAttribute('aria-label', 'Selected cosmetic')
  preview.append(productHeading(model, product, busy, actions.drive), shopVehiclePreview(product))
  if (isShopEffect(key.item)) preview.append(createShopColorChoices({ item: key.item, colors, color, driving: busy }, actions.selectColor))
  if (model.trialUnavailable && offer) preview.append(element('p', 'shop-note', model.trialUnavailable))
  return { preview, dock: purchaseDock(model, product, busy, actions) }
}

function productHeading(model: ShopStorefrontModel, product: SelectedShopProduct, busy: boolean, onDrive: () => void): HTMLElement {
  const { key, offer, appearance } = product
  const heading = element('div', 'shop-product-heading')
  const details = element('div')
  details.append(element('h3', 'shop-title', SHOP_ITEM_DETAILS[key.item].label), element('p', 'shop-note', SHOP_ITEM_DETAILS[key.item].description))
  heading.append(details)
  if (offer) {
    const drive = createMenuAction('Test drive', 'shop-drive', onDrive)
    drive.classList.add('shop-test-drive')
    drive.disabled = busy || Boolean(model.unavailable) || !appearance || Boolean(model.trialUnavailable)
    heading.append(drive)
  }
  return heading
}

function purchaseDock(model: ShopStorefrontModel, product: SelectedShopProduct, busy: boolean, actions: ProductActions): HTMLElement {
  const { owned, offer, appearance } = product
  const dock = createUiSurface('section', 'shop-purchase-dock')
  dock.setAttribute('aria-label', 'Purchase and equipment')
  const status = element('div', 'shop-product-status')
  const disabled = busy || Boolean(model.unavailable)
  if (owned) {
    status.append(element('strong', 'shop-dock-price', alreadyEquipped(product) ? 'Equipped' : 'Owned'))
    const equip = equipmentAction(product, disabled, actions.equip)
    equip.classList.add('shop-primary-action')
    dock.append(status, equip)
  } else if (offer) {
    const shortfall = Math.max(0, offer.price - model.wallet.coins)
    status.append(offerPrice(offer))
    if (shortfall) status.append(element('p', 'shop-note', `${shortfall.toLocaleString()} more coins needed`))
    const checkout = createMenuAction(shortfall ? 'Get coins' : 'Buy', 'shop-buy', actions.checkout, 'primary')
    checkout.classList.add('shop-primary-action')
    checkout.disabled = disabled || !appearance
    dock.append(status, checkout)
  }
  return dock
}

function offerPrice(offer: ShopOffer): HTMLElement {
  const price = element('strong', 'shop-dock-price', `${offer.price.toLocaleString()} coins`)
  const coin = element('span', 'shop-coin-icon')
  coin.setAttribute('aria-hidden', 'true')
  price.prepend(coin)
  if (offer.basePrice && offer.basePrice > offer.price) price.prepend(element('del', 'shop-old-price', `${offer.basePrice.toLocaleString()} coins`), ' ')
  return price
}

export function shopVehiclePreview(product: SelectedShopProduct): HTMLElement {
  const preview = createUiSurface('div', 'shop-vehicle-art', 'artwork')
  renderVehiclePreview(preview, product)
  const skin = product.appearance ? product.appearance.skin : product.skin
  if (needsStudioArt(product.key.car, skin)) {
    void loadStudioSkin(skin).then(() => {
      if (preview.isConnected) renderVehiclePreview(preview, product)
    }, () => {
      if (preview.isConnected) preview.append(element('p', 'shop-note', 'Skin artwork unavailable.'))
    })
  }
  return preview
}

function renderVehiclePreview(preview: HTMLElement, product: SelectedShopProduct): void {
  const { key, skin, appearance, equipment } = product
  const car = key.car
  const body = appearance ? appearance.skin : skin
  const bitmap = getVehicleBodyBitmap(car, body)
  const fixed = isShopFinish(key.item) && (skin === SLEIGH_SKIN_ID || Boolean(body && bitmap && !canApplyVehicleFinish(bitmap)))
  const resolvedBody = fixed ? undefined : body
  const previewAppearance = shopProductAppearance({ appearance, equipment })
  const art = previewArtwork(car, resolvedBody, previewAppearance)
  const glow = previewAppearance?.neon
  if (glow) preview.style.setProperty('--shop-glow', PAINT_COLORS[glow].swatch)
  else preview.style.removeProperty('--shop-glow')
  preview.replaceChildren(art)
  if (fixed) preview.append(element('p', 'shop-note', `${SHOP_ITEM_DETAILS[key.item].label} is shown on the stock body for this skin.`))
}

export function shopProductAppearance({ appearance, equipment }: Pick<SelectedShopProduct, 'appearance' | 'equipment'>): ShopAppearance | undefined {
  if (!appearance) return undefined
  const bitmap = getVehicleBodyBitmap(appearance.car, appearance.skin)
  const fixed = appearance.skin === SLEIGH_SKIN_ID || Boolean(bitmap && !canApplyVehicleFinish(bitmap))
  const finish = fixed ? 'matte' : equipment.finish ?? 'matte'
  const equip: ShopAppearance = { ...appearance, ...equipment, finish }
  const trial = fixed && appearance.finish !== 'matte' ? { ...appearance, skin: undefined } : appearance
  return shopAppearanceWithTrial(equip, trial)
}

function previewArtwork(car: CarId, skin: VehicleSkinId | undefined, appearance: ShopAppearance | undefined): HTMLElement {
  const bitmap = getVehicleBodyBitmap(car, skin)
  const artwork = bitmap && appearance ? withShopEffectPreview(createShopVehicleBitmap(bitmap, appearance), appearance) : element('img')
  if (artwork instanceof HTMLImageElement) {
    artwork.src = vehicleSkinUrl(car, skin)
    artwork.alt = CAR_SPECS[car].name
    artwork.draggable = false
  } else {
    artwork.setAttribute('role', 'img')
    artwork.setAttribute('aria-label', `${CAR_SPECS[car].name} cosmetic preview`)
  }
  return artwork
}
