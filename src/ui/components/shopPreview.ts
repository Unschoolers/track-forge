import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export type ShopPreviewItem = typeof SHOP_PREVIEW_ITEMS[number]

export interface ShopPreviewModel {
  readonly item: ShopPreviewItem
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
  metallic: { label: 'Metallic', description: 'A reflective finish in your current paint.' },
  neon: { label: 'Neon', description: 'Underglow in any paint color you’ve unlocked.' },
} satisfies Record<ShopPreviewItem, { label: string; description: string }>

export function createShopPreview(model: ShopPreviewModel, actions: ShopPreviewActions): HTMLElement {
  const preview = createUiSurface('section', 'garage-shop-preview')
  preview.setAttribute('aria-label', 'Shop try-on')
  const items = element('div', 'garage-shop-items')
  items.setAttribute('role', 'group')
  items.setAttribute('aria-label', 'Preview item')
  for (const item of SHOP_PREVIEW_ITEMS) {
    const choice = createMenuAction(SHOP_ITEM_DETAILS[item].label, `shop-preview-${item}`, () => actions.selectItem(item))
    choice.classList.add('garage-shop-action')
    choice.setAttribute('aria-pressed', String(model.item === item))
    choice.disabled = model.driving
    items.append(choice)
  }
  preview.append(items, element('p', 'garage-shop-note', SHOP_ITEM_DETAILS[model.item].description))
  if (model.stockBody) preview.append(element('p', 'garage-shop-note', 'Metallic is shown on the stock body for this skin.'))
  if (model.item === 'neon') preview.append(createShopNeonChoices(model, actions.selectColor))
  const status = element('p', model.driveError ? 'garage-error' : 'garage-shop-note', previewStatus(model))
  status.setAttribute('role', model.driveError ? 'alert' : 'status')
  const footer = element('div', 'garage-shop-actions')
  const drive = createMenuAction(model.driving ? 'Loading…' : 'Test drive', 'shop-test-drive', actions.drive, 'primary')
  drive.disabled = model.driving || Boolean(model.driveUnavailable) || (model.item === 'neon' && !model.color)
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
  return model.driveUnavailable ?? 'Preview only. Your equipment stays the same.'
}

export function createShopNeonChoices(model: Pick<ShopPreviewModel, 'colors' | 'color' | 'driving'>, select: ShopPreviewActions['selectColor']): HTMLElement {
  if (!model.colors.length) return element('p', 'garage-shop-note', 'Unlock a paint color to preview Neon.')
  const choices = element('div', 'garage-shop-colors')
  choices.setAttribute('role', 'group')
  choices.setAttribute('aria-label', 'Earned Neon colors')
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
