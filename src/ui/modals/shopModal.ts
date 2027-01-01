import { vehicleBodyLabel } from '@/presentation/vehicleArtwork'
import type { CarId } from '@/domain/model'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { ShopItemId } from '@/domain/progression/shopCatalog'
import { nextShopTransition } from '@/domain/progression/shopOffers'
import { createBillingOffers } from '@/ui/components/billingOffers'
import { setLoadingOverlay } from '@/ui/components/loadingOverlay'
import { SHOP_ITEM_DETAILS } from '@/ui/components/shopPreview'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame, type ModalFrame } from './modalFrame'
import { createShopCheckout, quoteCheckout, sameShopReview, shopNow, type ShopCheckoutDraft, type ShopReview } from './shopCheckout'
import { catalogSelection, createShopCatalog, createShopProduct, selectedShopProduct, shopCarPreview, shopCategoryFor, shopProductAppearance, shopVehiclePreview, type ShopCategory } from './shopProducts'
import type { ShopStorefrontActions, ShopStorefrontModel, ShopStorefrontResult } from './shopStorefrontModel'

export type { ShopStorefrontActions, ShopStorefrontModel, ShopStorefrontRequest, ShopStorefrontResult } from './shopStorefrontModel'

type Stage =
  | { readonly kind: 'browse' }
  | { readonly kind: 'draft'; readonly draft: ShopCheckoutDraft }
  | { readonly kind: 'review'; readonly draft: ShopCheckoutDraft; readonly review: ShopReview }

interface ShopScreen {
  model: ShopStorefrontModel
  readonly actions: ShopStorefrontActions
  readonly frame: ModalFrame
  car: CarId
  item: ShopItemId | undefined
  color: PaintColor | undefined
  category: ShopCategory | undefined
  stage: Stage
  busy: AbortController | undefined
  waiting: boolean
  disposed: boolean
  offers?: HTMLElement
  alert: string | undefined
  transition: ReturnType<typeof setTimeout> | undefined
}

const screens = new WeakMap<HTMLElement, ShopScreen>()
const MAX_TIMER_DELAY = 2_147_483_647
const REVIEW_CHANGED = 'Shop terms changed. Review the updated quantities before confirming.'

export function createShopModal(model: ShopStorefrontModel, actions: ShopStorefrontActions): HTMLElement {
  const frame = createModalFrame('Shop', '', () => back(screen), 'shop-modal', 'screen')
  const screen: ShopScreen = {
    model, actions, frame, car: model.car, item: model.item, color: model.color, category: undefined,
    stage: initialStage(model), busy: undefined, waiting: false, disposed: false, alert: undefined, transition: undefined,
  }
  actions.registerCleanup?.(() => dispose(screen))
  if (!screen.disposed) {
    screens.set(frame.overlay, screen)
    render(screen)
    scheduleTransition(screen)
  }
  return frame.overlay
}

function dispose(screen: ShopScreen): void {
  if (screen.disposed) return
  screen.disposed = true
  screen.busy?.abort()
  clearTimeout(screen.transition)
  setLoadingOverlay(screen.frame.overlay, undefined)
  screens.delete(screen.frame.overlay)
}

export function refreshShopModal(root: HTMLElement, model: ShopStorefrontModel): boolean {
  const screen = screens.get(root)
  if (!screen) return false
  updateModel(screen, model)
  render(screen)
  scheduleTransition(screen)
  return true
}

function initialStage(model: ShopStorefrontModel): Stage {
  return model.startInExchange ? { kind: 'draft', draft: {} } : { kind: 'browse' }
}

function updateModel(screen: ShopScreen, model: ShopStorefrontModel): void {
  const scopeChanged = screen.model.accountScope !== model.accountScope
  const revisionChanged = screen.model.revision !== model.revision
  screen.model = model
  if (revisionChanged) screen.waiting = false
  if (scopeChanged) {
    screen.busy?.abort()
    screen.busy = undefined
    screen.waiting = false
    screen.alert = undefined
    screen.car = model.car
    screen.item = model.item
    screen.color = model.color
    screen.category = undefined
    delete screen.offers
    screen.stage = initialStage(model)
    return
  }
  if (screen.stage.kind === 'review' && !screen.busy && !model.loading) validateReview(screen, screen.stage)
}

function scheduleTransition(screen: ShopScreen): void {
  clearTimeout(screen.transition)
  const { model } = screen
  if (model.now !== undefined || screen.disposed) return
  const now = shopNow(model)
  const transition = nextShopTransition(model.config, now)
  if (!transition) return
  screen.transition = setTimeout(() => {
    if (screen.disposed) return
    refreshShopModal(screen.frame.overlay, screen.model)
    if (Date.now() >= transition) screen.actions.refreshOffers?.()
  }, Math.min(MAX_TIMER_DELAY, Math.max(1, transition - now)))
}

function back(screen: ShopScreen): void {
  if (screen.disposed) return
  screen.busy?.abort()
  screen.busy = undefined
  screen.alert = undefined
  if (screen.stage.kind === 'browse') {
    dispose(screen)
    screen.actions.close()
    return
  }
  if (screen.stage.kind === 'review') {
    screen.stage = { kind: 'draft', draft: screen.stage.draft }
    render(screen, 'shop-review')
  } else {
    delete screen.offers
    const wasPurchase = Boolean(screen.stage.draft.key)
    screen.stage = { kind: 'browse' }
    render(screen, wasPurchase ? 'shop-buy' : 'shop-exchange')
  }
}

function render(screen: ShopScreen, focusAction?: string): void {
  const { frame, stage } = screen
  const active = document.activeElement
  const restore = active instanceof HTMLElement && frame.overlay.contains(active) ? active.dataset.action : undefined
  frame.overlay.classList.toggle('shop-browsing', stage.kind === 'browse')
  const body = element('div', 'shop-body')
  const wallet = shopWalletStrip(screen)
  const previousWallet = frame.header.querySelector('.shop-wallet')
  if (previousWallet) previousWallet.replaceWith(wallet)
  else frame.header.append(wallet)
  appendShopNotices(screen, body)
  setLoadingOverlay(frame.overlay, shopLoadingMessage(screen))
  renderStage(screen, body)
  frame.body.replaceChildren(body)
  const action = focusAction ?? restore
  if (action) (frame.overlay.querySelector<HTMLButtonElement>(`[data-action="${action}"]:not(:disabled)`)
    ?? frame.header.querySelector<HTMLButtonElement>('.modal-back'))?.focus({ preventScroll: true })
  if (focusAction) frame.body.scrollTop = 0
}

function appendShopNotices(screen: ShopScreen, body: HTMLElement): void {
  const { model, alert } = screen
  if (model.guest) body.append(guestReminder(screen.actions))
  const message = alert ?? (model.loading ? undefined : model.unavailable)
  if (message) {
    const notice = element('p', 'shop-notice', message)
    notice.setAttribute('role', alert ? 'alert' : 'status')
    body.append(notice)
  }
}

function renderStage(screen: ShopScreen, body: HTMLElement): void {
  const { frame, stage } = screen
  if (stage.kind !== 'browse') frame.body.before(frame.header)
  if (stage.kind === 'draft') appendCoinOffers(screen, body, stage.draft)
  if (stage.kind === 'browse') body.append(browse(screen))
  else if (stage.kind === 'draft') body.append(createShopCheckout(screenModel(screen), stage.draft, review => {
    screen.stage = { kind: 'review', draft: stage.draft, review }
    render(screen, 'shop-review-back')
  }))
  else body.append(confirmation(screen, stage))
}

function appendCoinOffers(screen: ShopScreen, body: HTMLElement, draft: ShopCheckoutDraft) {
  const { billing } = screen.actions
  if (!billing || draft.key || screen.model.guest || screen.model.unavailable) return
  screen.offers ??= createBillingOffers(billing)
  body.append(screen.offers)
}

function shopWalletStrip(screen: ShopScreen): HTMLElement {
  const { model, stage } = screen
  const panel = createUiSurface('section', 'shop-wallet', 'dense')
  panel.setAttribute('aria-label', 'Shop wallet')
  const balance = `${model.wallet.coins.toLocaleString()} coins`
  if (stage.kind === 'browse') {
    const exchange = createMenuAction('', 'shop-exchange', () => beginCheckout(screen, {}))
    exchange.classList.add('shop-wallet-exchange')
    exchange.setAttribute('aria-label', `Sell spare Super Rare cans (${balance})`)
    if (screen.actions.billing && !model.guest) exchange.setAttribute('aria-label', `Buy coins or sell spare cans (${balance})`)
    exchange.title = `${model.config.rate} coins per spare Super Rare can`
    const plus = element('span', 'shop-wallet-plus', '+')
    plus.setAttribute('aria-hidden', 'true')
    exchange.append(element('strong', 'shop-balance', balance), plus)
    exchange.disabled = Boolean(screen.busy || screen.waiting || model.unavailable)
    panel.append(exchange)
  } else {
    const funds = element('div', 'shop-wallet-funds')
    const rate = element('span', 'shop-note', `${model.config.rate} coins / spare SR`)
    rate.setAttribute('aria-label', `${model.config.rate} coins per spare Super Rare can`)
    funds.append(element('strong', 'shop-balance', balance), rate)
    panel.append(funds)
  }
  return panel
}

function guestReminder(actions: ShopStorefrontActions): HTMLElement {
  const panel = createUiSurface('section', 'shop-account')
  panel.append(element('p', 'shop-guest', 'Guest accounts expire after 30 days of inactivity.'))
  if (actions.secureAccount) panel.append(createMenuAction('Secure account', 'shop-secure-account', actions.secureAccount))
  return panel
}

function shopLoadingMessage({ model, waiting }: ShopScreen): string | undefined {
  return model.loading ?? (waiting && !model.unavailable ? 'Refreshing your Shop balance…' : undefined)
}

function screenModel(screen: ShopScreen): ShopStorefrontModel {
  const { model, actions, busy } = screen
  const loading = shopLoadingMessage(screen)
  const unavailable = model.unavailable ?? loading ?? (busy ? 'Please wait…' : undefined)
  const trialUnavailable = model.trialUnavailable ?? (actions.testDrive ? undefined : 'Test drive unavailable.')
  return { ...model, loading, unavailable, trialUnavailable }
}

function browse(screen: ShopScreen): HTMLElement {
  const model = screenModel(screen)
  screen.item = catalogSelection(model, screen)
  if (screen.item && !screen.category) screen.category = shopCategoryFor(screen.item)
  const products = element('div', 'shop-browse')
  const { carPicker, catalog } = createShopCatalog(model, screen, {
    selectCar: car => select(screen, { car, color: undefined }),
    selectCategory: category => select(screen, { category, item: undefined, color: undefined }),
    selectItem: item => selectProduct(screen, item),
  })
  const showroom = element('div', 'shop-showroom')
  showroom.append(screen.frame.header)
  const controls = element('div', 'shop-controls')
  controls.append(catalog)
  const product = currentProduct(screen)
  if (product?.owned || product?.offer) {
    const { preview, options, dock } = createShopProduct(model, product, Boolean(screen.busy || screen.waiting), {
      selectColor: color => select(screen, { color }),
      checkout: () => beginCheckout(screen, { key: product.key }),
      openGarage: () => { if (!screen.disposed) screen.actions.openGarage(product.key.car) },
      drive: () => { void tryDrive(screen) },
    })
    showroom.append(preview)
    catalog.append(options)
    controls.append(dock)
  } else showroom.append(shopCarPreview(screen.car))
  showroom.append(carPicker)
  products.append(showroom, controls)
  return products
}

function select(screen: ShopScreen, choice: Partial<Pick<ShopScreen, 'car' | 'category' | 'item' | 'color'>>): void {
  if (screen.busy || screen.disposed) return
  Object.assign(screen, choice)
  screen.alert = undefined
  render(screen)
  if (choice.color) {
    const selected = screen.frame.body.querySelector<HTMLElement>('.garage-shop-colors [aria-pressed="true"]')
    selected?.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  }
}

function selectProduct(screen: ShopScreen, item: ShopItemId): void {
  if (screen.busy || screen.disposed) return
  select(screen, { item, color: undefined })
}

function currentProduct(screen: ShopScreen) {
  const { model, car, item, color } = screen
  return item ? selectedShopProduct(model, { car, item }, color) : undefined
}

function beginCheckout(screen: ShopScreen, draft: ShopCheckoutDraft): void {
  if (screen.busy || screen.waiting || screen.disposed) return
  if (draft.key && screen.model.unavailable) return
  screen.alert = undefined
  screen.stage = { kind: 'draft', draft }
  render(screen, 'shop-review')
}

function confirmation(screen: ShopScreen, stage: Extract<Stage, { kind: 'review' }>): HTMLElement {
  const { request, balance, credited } = stage.review
  const section = createUiSurface('section', 'shop-confirmation')
  section.setAttribute('aria-label', 'Confirm Shop transaction')
  if (request.kind === 'purchase') {
    const { key } = request
    section.append(element('h3', 'shop-title', `Buy ${SHOP_ITEM_DETAILS[key.item].label} for the ${vehicleBodyLabel(key.car).toLowerCase()}?`),
      shopVehiclePreview(selectedShopProduct(screen.model, key, screen.color)))
  } else section.append(element('h3', 'shop-title', 'Sell these cans?'))
  const lines = element('ul', 'shop-confirm-lines')
  for (const { color, count } of request.lines) {
    lines.append(element('li', '', `${count} ${PAINT_COLORS[color].label} ${count === 1 ? 'can' : 'cans'}`))
  }
  section.append(element('p', 'shop-note', `Current balance: ${screen.model.wallet.coins} coins`))
  if (request.kind === 'purchase') section.append(element('p', 'shop-note', `Price: ${request.price} coins`))
  if (request.lines.length) section.append(lines, element('p', 'shop-note', `Coins added: ${credited}`))
  section.append(element('p', 'shop-total', `Coins remaining: ${balance}`))
  const buttons = element('div', 'shop-actions')
  const accept = createMenuAction(screen.busy ? 'Submitting…' : 'Confirm', 'shop-confirm',
    () => { void confirm(screen, stage) }, 'primary')
  accept.disabled = Boolean(screen.busy || screen.waiting || screen.model.unavailable)
  buttons.append(createMenuAction('Back to quantities', 'shop-review-back', () => back(screen)), accept)
  section.append(buttons)
  return section
}

function validateReview(screen: ShopScreen, stage: Extract<Stage, { kind: 'review' }>): boolean {
  const current = quoteCheckout(screen.model, stage.draft)
  if (current.ok && sameShopReview(stage.review, current.review) && !screen.model.unavailable) return true
  screen.stage = { kind: 'draft', draft: stage.draft }
  screen.alert = screen.model.unavailable ?? REVIEW_CHANGED
  return false
}

async function confirm(screen: ShopScreen, stage: Extract<Stage, { kind: 'review' }>): Promise<void> {
  if (screen.stage !== stage || screen.busy || screen.waiting || screen.disposed || screen.model.loading) return
  if (!validateReview(screen, stage)) { render(screen, 'shop-review'); return }
  const request = stage.review.request
  const appearance = request.kind === 'purchase' ? shopProductAppearance(selectedShopProduct(screen.model, request.key, screen.color)) : undefined
  await submit(screen, request, appearance)
}

function handleCheckoutResult(screen: ShopScreen, result: ShopStorefrontResult, submittedRevision: number, appearance?: ShopAppearance): void {
  if (!result.ok) {
    if (screen.stage.kind === 'review') screen.stage = { kind: 'draft', draft: screen.stage.draft }
    screen.alert = result.message
    return
  }
  screen.waiting = !result.model && screen.model.revision === submittedRevision
  screen.stage = { kind: 'browse' }
  if (result.receipt.command.kind === 'purchase' && appearance) screen.actions.purchaseConfirmed?.(result.receipt, appearance)
}

async function submit(screen: ShopScreen, request: ShopReview['request'], appearance?: ShopAppearance): Promise<void> {
  if (screen.busy || screen.waiting || screen.disposed || screen.model.unavailable) return
  const controller = startOperation(screen)
  const submittedRevision = screen.model.revision
  try {
    const result = await screen.actions.submit(request, controller.signal)
    if (controller.signal.aborted) return
    if (result.model) updateModel(screen, result.model)
    if (controller.signal.aborted) return
    handleCheckoutResult(screen, result, submittedRevision, appearance)
  } catch {
    if (!controller.signal.aborted) screen.alert = 'The Shop could not confirm this action. Try again when connected.'
  } finally {
    finishOperation(screen, controller)
  }
}

async function tryDrive(screen: ShopScreen): Promise<void> {
  const { actions, model } = screen
  const product = currentProduct(screen)
  if (!product?.appearance || !product.offer || !actions.testDrive || model.trialUnavailable || screen.busy || screen.disposed) return
  const controller = startOperation(screen)
  try {
    await actions.testDrive(product.appearance, controller.signal)
  } catch {
    if (!controller.signal.aborted) screen.alert = 'Test drive unavailable. Try again.'
  } finally {
    finishOperation(screen, controller)
  }
}

function startOperation(screen: ShopScreen): AbortController {
  const controller = new AbortController()
  screen.busy = controller
  screen.alert = undefined
  render(screen)
  return controller
}

function finishOperation(screen: ShopScreen, controller: AbortController): void {
  if (controller.signal.aborted || screen.disposed) return
  screen.busy = undefined
  render(screen)
}
