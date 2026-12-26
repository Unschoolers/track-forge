import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import type { ShopEffect } from '@/domain/progression/shopCatalog'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createShopColorChoices, SHOP_ITEM_DETAILS } from './shopPreview'
import './garageColorPicker.css'

interface PickerOptions {
  readonly effect: ShopEffect
  readonly colors: readonly PaintColor[]
  readonly current: PaintColor | undefined
  readonly select: (color: PaintColor | undefined) => void
}

function effectCircle(color?: PaintColor) {
  const circle = element('span', 'garage-shop-swatch')
  circle.setAttribute('aria-hidden', 'true')
  if (color) circle.style.setProperty('--shop-swatch', PAINT_COLORS[color].swatch)
  else circle.classList.add('garage-color-empty')
  return circle
}

export function createEffectSwatch(options: PickerOptions, open: (trigger: HTMLButtonElement) => void) {
  const { effect, current } = options
  const name = current ? PAINT_COLORS[current].label : 'None'
  const trigger = createMenuAction('', `garage-color-${effect}`, () => open(trigger))
  trigger.classList.add('garage-color-trigger')
  trigger.setAttribute('aria-label', `${SHOP_ITEM_DETAILS[effect].label} color, ${name}`)
  trigger.setAttribute('aria-haspopup', 'dialog')
  const arrow = element('span', 'garage-color-arrow', '▾')
  arrow.setAttribute('aria-hidden', 'true')
  trigger.append(effectCircle(current), element('span', 'garage-color-name', name), arrow)
  return trigger
}

/** The Garage owns Back and the picker lifetime, including inventory refresh and car changes. */
export function openEffectPalette(trigger: HTMLButtonElement, options: PickerOptions, onDismiss: () => void) {
  const card = trigger.closest<HTMLElement>('.modal-card')
  const host = card?.parentElement
  if (!card || !host) return
  const { effect, colors, current, select } = options
  const label = `${SHOP_ITEM_DETAILS[effect].label} color`
  const overlay = createUiSurface('div', 'modal-overlay garage-color-overlay', 'dense')
  const panel = createUiSurface('section', 'garage-color-picker')
  panel.setAttribute('role', 'dialog')
  panel.setAttribute('aria-modal', 'true')
  panel.setAttribute('aria-label', label)
  const dismiss = () => {
    if (!overlay.parentElement) return
    overlay.remove()
    onDismiss()
    card.inert = false
    trigger.focus({ preventScroll: true })
  }
  const close = createMenuAction('×', 'garage-color-close', dismiss)
  close.setAttribute('aria-label', 'Close color picker')
  close.classList.add('tf-menu-icon-action')
  const header = element('div', 'garage-color-heading')
  header.append(element('h3', 'modal-title', label), close)
  const choose = (color: PaintColor | undefined) => {
    if (!overlay.parentElement) return
    dismiss()
    if (color !== current) select(color)
  }
  const none = createMenuAction('None', 'garage-color-none', () => choose(undefined))
  none.classList.add('garage-shop-action', 'garage-color-none')
  none.setAttribute('aria-pressed', String(current === undefined))
  none.prepend(effectCircle())
  const choices = createShopColorChoices({ item: effect, colors, color: current, driving: false }, choose)
  panel.append(header, none, choices)
  overlay.append(panel)
  overlay.addEventListener('click', event => { if (event.target === overlay) dismiss() })
  overlay.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  })
  card.inert = true
  host.prepend(overlay)
  const selected = choices.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? none
  selected.focus({ preventScroll: true })
  return dismiss
}
