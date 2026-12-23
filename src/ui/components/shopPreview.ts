import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { CAR_SPECS } from '@/domain/config'
import { isShopEffect, type ShopItemId, type ShopKey } from '@/domain/progression/shopCatalog'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export type ShopPreviewItem = ShopItemId

export interface ShopPreviewModel {
  readonly items: readonly ShopPreviewItem[]
  readonly item: ShopPreviewItem | undefined
  readonly colors: readonly PaintColor[]
  readonly color: PaintColor | undefined
  readonly stockBody: boolean
  readonly driveUnavailable: string | undefined
  readonly driving: boolean
  readonly driveError: boolean
}

export interface ShopPreviewActions {
  selectItem(item: ShopPreviewItem): void
  selectColor(color: PaintColor): void
  drive(): void
  close(): void
}

export const SHOP_ITEM_DETAILS = {
  metallic: { label: 'Metallic', description: 'Fine metallic shine in your chosen paint.' },
  chrome: { label: 'Chrome', description: 'Mirror-bright bands of reflected light.' },
  pearlescent: { label: 'Pearlescent', description: 'Shifts color as you turn.' },
  streaks: { label: 'Tire streaks', description: 'Leave twin tracks on asphalt when you skid.' },
  smoke: { label: 'Tire smoke', description: 'Color your tire smoke when braking or drifting on asphalt.' },
  neon: { label: 'Neon', description: 'Light up the road in any unlocked color.' },
  lightTrails: { label: 'Light trails', description: 'Leave glowing ribbons from your rear lights while moving.' },
} satisfies Record<ShopPreviewItem, { label: string; description: string }>

export function shopDisplayName({ car, item }: ShopKey): string {
  return `${CAR_SPECS[car].name} · ${SHOP_ITEM_DETAILS[item].label}`
}

export function createShopPreview(model: ShopPreviewModel, actions: ShopPreviewActions): HTMLElement {
  const preview = createUiSurface('section', 'garage-shop-preview')
  preview.setAttribute('aria-label', 'Shop try-on')
  const items = element('div', 'garage-shop-items')
  items.setAttribute('role', 'group')
  items.setAttribute('aria-label', 'Preview item')
  for (const item of model.items) {
    const choice = createMenuAction(SHOP_ITEM_DETAILS[item].label, `shop-preview-${item}`, () => actions.selectItem(item))
    choice.classList.add('garage-shop-action')
    choice.setAttribute('aria-pressed', String(model.item === item))
    choice.disabled = model.driving
    items.append(choice)
  }
  const { item } = model
  if (item) preview.append(items, element('p', 'garage-shop-note', SHOP_ITEM_DETAILS[item].description))
  if (item && model.stockBody) preview.append(element('p', 'garage-shop-note', `${SHOP_ITEM_DETAILS[item].label} is shown on the stock body for this skin.`))
  if (isShopEffect(item)) preview.append(createShopColorChoices({ ...model, item }, actions.selectColor))
  const status = element('p', model.driveError ? 'garage-error' : 'garage-shop-note', previewStatus(model))
  status.setAttribute('role', model.driveError ? 'alert' : 'status')
  const footer = element('div', 'garage-shop-actions')
  const drive = createMenuAction(model.driving ? 'Loading…' : 'Test drive', 'shop-test-drive', actions.drive, 'primary')
  drive.disabled = !item || model.driving || Boolean(model.driveUnavailable) || (isShopEffect(model.item) && !model.color)
  const back = createMenuAction('Back to Appearance', 'shop-preview-back', actions.close)
  back.classList.add('garage-shop-action')
  drive.classList.add('garage-shop-action')
  footer.append(back, drive)
  preview.append(status, footer)
  return preview
}

function previewStatus(model: ShopPreviewModel): string {
  if (model.driveError) return 'Test drive unavailable. Try again.'
  if (model.driving) return 'Loading test track…'
  return model.driveUnavailable ?? (model.item ? 'Preview only. Your equipment stays the same.' : 'No previews are available for this car.')
}

export function createShopColorChoices(model: Pick<ShopPreviewModel, 'colors' | 'color' | 'driving'> & { item: ShopPreviewItem }, select: ShopPreviewActions['selectColor']): HTMLElement {
  if (!model.colors.length) return element('p', 'garage-shop-note', `Unlock a paint color to preview ${SHOP_ITEM_DETAILS[model.item].label}.`)
  const choices = element('div', 'garage-shop-colors')
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', `Earned ${SHOP_ITEM_DETAILS[model.item].label} colors`)
  for (const color of model.colors) {
    const { label, swatch } = PAINT_COLORS[color]
    const choice = createMenuAction(label, `shop-color-${color}`, () => select(color))
    choice.classList.add('garage-shop-action')
    choice.setAttribute('aria-pressed', String(model.color === color))
    choice.disabled = model.driving
    const dot = element('span', 'garage-shop-swatch')
    dot.style.setProperty('--shop-swatch', swatch)
    dot.setAttribute('aria-hidden', 'true')
    choice.prepend(dot)
    choices.append(choice)
  }
  return choices
}
