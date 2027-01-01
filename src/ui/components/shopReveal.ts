import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import type { FeedbackPort } from '@/application/ports/feedback'
import type { GraphicsQuality } from '@/application/ports/storage'
import { PAINT_COLORS } from '@/domain/progression/carPaint'
import { SHOP_ITEM_DETAILS } from './shopPreview'
import { isShopFinish } from '@/domain/progression/shopCatalog'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { decodeShopReceipt, type ShopReceipt } from '@/domain/progression/shopCommand'
import { getVehicleBodyBitmap, vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { canApplyVehicleFinish, createShopVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { PlayVictoryFireworks } from './victoryCelebration'
import './shopReveal.css'

interface ShopRevealOptions {
  readonly receipt: ShopReceipt
  readonly appearance: ShopAppearance
  readonly feedback: FeedbackPort
  readonly quality: GraphicsQuality
  readonly playVictoryFireworks?: PlayVictoryFireworks | undefined
  readonly onEquip: (signal: AbortSignal) => Promise<void>
  readonly onDone: () => void
}

const REVEAL_DURATION_MS = 1_900
const presented = new Set<string>()
const active = new WeakMap<HTMLElement, { operationId: string; cleanup: () => void }>()

function purchaseForAppearance({ receipt, appearance }: ShopRevealOptions) {
  const verified = decodeShopReceipt(receipt)
  if (verified?.command.kind !== 'purchase') return undefined
  const { item, car } = verified.command.key
  if (car !== appearance.car) return undefined
  const matches = isShopFinish(item) ? appearance.finish === item : Boolean(appearance[item])
  return matches ? SHOP_ITEM_DETAILS[item].label : undefined
}

function vehicleArt(appearance: ShopAppearance, label: string): HTMLCanvasElement | HTMLImageElement {
  const { car, skin, finish } = appearance
  try {
    const body = getVehicleBodyBitmap(car, skin)
    if (body && (finish === 'matte' || canApplyVehicleFinish(body))) {
      return labeledVehicle(withShopEffectPreview(createShopVehicleBitmap(body, appearance), appearance), label)
    }
    const stock = skin ? getVehicleBodyBitmap(car) : undefined
    if (stock) {
      const stockAppearance = { ...appearance, skin: undefined }
      return labeledVehicle(withShopEffectPreview(createShopVehicleBitmap(stock, stockAppearance), stockAppearance), label)
    }
  } catch (error) {
    console.error('Shop reveal vehicle rendering failed.', error)
  }
  const image = element('img')
  image.alt = label
  image.src = vehicleBitmapUrl(car)
  image.draggable = false
  return image
}

function labeledVehicle(canvas: HTMLCanvasElement, label: string): HTMLCanvasElement {
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', label)
  return canvas
}

function createRevealStage(appearance: ShopAppearance, car: string, item: string) {
  const stage = createUiSurface('div', 'shop-reveal-stage', 'artwork')
  const sparks = element('div', 'shop-reveal-sparks')
  sparks.setAttribute('aria-hidden', 'true')
  const vehicle = element('div', 'shop-reveal-car')
  vehicle.append(vehicleArt(appearance, `${car} · ${item}`))
  if (appearance.neon) vehicle.style.setProperty('--shop-reveal-neon', PAINT_COLORS[appearance.neon].swatch)
  stage.append(sparks, vehicle)
  return { stage, sparks }
}

function hideShopContents(card: HTMLElement, title: string): () => void {
  const panes = [...card.children].flatMap(pane => pane instanceof HTMLElement
    ? [{ pane, hidden: pane.hidden, inert: pane.inert }] : [])
  const titleAttributes = ['aria-label', 'aria-labelledby'].map(name => ({ name, value: card.getAttribute(name) }))
  for (const { pane } of panes) {
    pane.hidden = true
    pane.inert = true
  }
  card.removeAttribute('aria-labelledby')
  card.setAttribute('aria-label', title)
  card.classList.add('shop-reveal-open')
  return () => {
    card.classList.remove('shop-reveal-open')
    for (const { pane, hidden, inert } of panes) {
      pane.hidden = hidden
      pane.inert = inert
    }
    for (const { name, value } of titleAttributes) {
      if (value === null) card.removeAttribute(name)
      else card.setAttribute(name, value)
    }
  }
}

interface RevealActions {
  readonly skip: () => void
  readonly equip: () => void
  readonly done: () => void
}

function prepareReveal(appearance: ShopAppearance, receipt: ShopReceipt, item: string, actions: RevealActions) {
  const root = element('div', 'shop-reveal')
  const title = `${item} unlocked`
  const car = vehicleBodyLabel(appearance.car)
  const { stage, sparks } = createRevealStage(appearance, car, item)
  const heading = element('h2', '', title)
  const details = element('p', 'shop-reveal-details', `${car} · ${receipt.spent} coins spent · ${receipt.balance} left`)
  const status = element('p', 'shop-reveal-status')
  status.setAttribute('role', 'alert')
  status.hidden = true
  const controls = element('div', 'shop-reveal-actions')
  const skip = createMenuAction('Skip', 'shop-reveal-skip', actions.skip)
  const done = createMenuAction('Done', 'shop-reveal-done', actions.done)
  const equip = createMenuAction('Equip now', 'shop-reveal-equip', actions.equip, 'primary')
  controls.append(skip, equip, done)
  root.append(heading, stage, details, status, controls)
  return { root, title, stage, sparks, status, skip, done, equip }
}

function startEffects(options: ShopRevealOptions, sparks: HTMLElement, revealResult: () => void): () => void {
  const sound = new AbortController()
  const timer = window.setTimeout(revealResult, REVEAL_DURATION_MS)
  let stopParticles: (() => void) | undefined
  try {
    options.feedback.handle({ type: 'ui', emphasis: 'confirm', sound: 'shop-unlock', signal: sound.signal })
    stopParticles = options.playVictoryFireworks?.(sparks, options.quality)
  } catch (error) {
    console.error('Shop celebration feedback unavailable.', error)
  }
  return () => {
    window.clearTimeout(timer)
    sound.abort()
    stopParticles?.()
    sparks.remove()
  }
}

function handleRevealKeys(event: KeyboardEvent, controls: readonly HTMLButtonElement[], dismiss: () => void) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    dismiss()
    return
  }
  if (event.key !== 'Tab') return
  const available = controls.filter(control => !control.hidden && !control.disabled)
  const focused = document.activeElement
  const index = focused instanceof HTMLButtonElement ? available.indexOf(focused) : -1
  const step = event.shiftKey ? -1 : 1
  available[(index + step + available.length) % available.length]?.focus()
  event.preventDefault()
}

function createReveal(host: HTMLElement, options: ShopRevealOptions, item: string, cinematic: boolean) {
  const { receipt, appearance } = options
  const card = host.querySelector<HTMLElement>(':scope > .modal-card') ?? host
  const previousFocus = document.activeElement
  const { root, title, stage, sparks, status, skip, done, equip } = prepareReveal(appearance, receipt, item, {
    skip: revealResult, equip: () => { void equipItem() }, done: finish,
  })
  const restore = hideShopContents(card, title)
  const lifetime = new AbortController()
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  let stopEffects: (() => void) | undefined
  let disposed = false
  let playing = cinematic && !motion?.matches

  function revealResult() {
    if (!playing || disposed) return
    playing = false
    stopEffects?.()
    stopEffects = undefined
    render()
    equip.focus({ preventScroll: true })
  }

  function onMotionChange(event: MediaQueryListEvent) {
    if (event.matches) revealResult()
  }

  function render() {
    root.dataset.playing = String(playing)
    skip.hidden = !playing
    equip.hidden = done.hidden = playing
  }

  function cleanup() {
    if (disposed) return
    disposed = true
    lifetime.abort()
    active.delete(host)
    motion?.removeEventListener?.('change', onMotionChange)
    stopEffects?.()
    root.remove()
    restore()
    if (previousFocus instanceof HTMLElement && card.contains(previousFocus))
      previousFocus.focus({ preventScroll: true })
  }

  function finish() {
    if (disposed) return
    cleanup()
    options.onDone()
  }

  async function equipItem() {
    if (disposed || equip.disabled || playing) return
    equip.disabled = true
    status.hidden = true
    try {
      await options.onEquip(lifetime.signal)
      finish()
    } catch (error) {
      if (disposed) return
      status.textContent = error instanceof Error ? error.message : 'Could not equip this item. Try again.'
      status.hidden = false
      equip.disabled = false
      equip.focus({ preventScroll: true })
    }
  }

  stage.addEventListener('click', revealResult)
  root.addEventListener('keydown', event => handleRevealKeys(event, [skip, equip, done], playing ? revealResult : finish))
  motion?.addEventListener?.('change', onMotionChange)
  render()
  card.append(root)
  active.set(host, { operationId: receipt.operationId, cleanup })
  const focus = () => { if (!disposed) (playing ? skip : equip).focus({ preventScroll: true }) }
  if (root.isConnected) focus()
  else queueMicrotask(focus)
  if (playing) stopEffects = startEffects(options, sparks, revealResult)
  return cleanup
}

/** Hosts a confirmed purchase over the existing Shop, preserving its optical source and focus. */
export function showShopReveal(host: HTMLElement, options: ShopRevealOptions): () => void {
  const item = purchaseForAppearance(options)
  if (!item) return () => undefined
  const operationId = options.receipt.operationId
  const current = active.get(host)
  if (current?.operationId === operationId) return current.cleanup
  current?.cleanup()
  const cinematic = !presented.has(operationId) && options.quality !== 'low'
  presented.add(operationId)
  return createReveal(host, options, item, cinematic)
}
