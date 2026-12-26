import { sameShopKey, type ShopKey } from '@/domain/progression/shopCatalog'
import {
  decodeShopConfig, decodeShopConfigWorkspace, MAX_SHOP_RATE, resolveOffer, type ShopConfig, type ShopConfigWorkspace,
} from '@/domain/progression/shopOffers'
import { button, createUiSurface, element } from '@/ui/dom'
import { createShopStudioArtwork } from './artwork'
import { createHistory, listingChanges } from './history'
import { createPriceList } from './prices'
import { amountInput, createListingEditor, datetime, labeledInput, listingName, previewInstant, utcLabel } from './schedule'
import './shopStudio.css'

type Request = (body?: Record<string, unknown>) => Promise<unknown>

export class ShopConfigConflict extends Error {
  constructor() { super('Shop terms changed. Your draft is still here. Reload live terms to start a new draft.') }
}

function createEditor(initial: ShopConfig, preview: ReturnType<typeof createPreview>, onEdit: () => void) {
  const fields = createUiSurface('fieldset', 'shop-studio-editor', 'dense')
  const rate = amountInput(initial.rate, MAX_SHOP_RATE)
  const listings = initial.listings.map(createListingEditor)
  const prices = createPriceList(listings, preview.element, showPreview)
  const issue = element('p', 'shop-studio-issue')
  issue.setAttribute('role', 'alert')
  fields.setAttribute('aria-label', 'Draft terms')
  fields.append(prices.panel, labeledInput('Coins per eligible SR can', rate))
  fields.addEventListener('input', event => {
    if (event.target instanceof Node && preview.element.contains(event.target)) {
      showPreview()
      return
    }
    issue.remove()
    onEdit()
    showPreview()
  })

  function read(items = listings) {
    return decodeShopConfig({ revision: initial.revision, rate: rate.valueAsNumber, listings: items.map(item => item.read()) })
  }

  function showPreview() {
    const current = prices.current()
    if (current) preview.update(current.key, read([current]))
  }

  function revealInvalid() {
    if (!read([])) {
      rate.focus()
      return `Check the exchange rate. Use a whole number from 1 to ${MAX_SHOP_RATE}.`
    }
    const invalid = listings.find(item => !read([item]))
    if (!invalid) return 'Check the draft terms.'
    prices.revealInvalid(invalid, issue)
    return 'Unpublished changes'
  }

  function restore(previous: ShopKey | undefined) {
    if (previous) prices.select(listings.find(listing => sameShopKey(previous, listing.key)))
  }
  return { fields, read, revealInvalid, restore, current: prices.current }
}

function previewTerms(config: ShopConfig, at: number): string {
  const listing = config.listings[0]
  if (!listing) return 'Choose a listing to preview.'
  if (!listing.published) return 'Unpublished'
  const offer = resolveOffer(config, listing, at)
  if (!offer && listing.window && at < listing.window.startsAt) return `Scheduled for\n${utcLabel(listing.window.startsAt)}`
  if (!offer) return 'Listing ended'
  const placement = offer.featured ? ' · Featured' : ''
  if (offer.salePrice !== undefined) return `On sale · ${offer.price} coins (base ${listing.price})${placement}`
  return `Available · ${offer.price} coins${placement}`
}

function createPreview() {
  const preview = createUiSurface('section', 'shop-studio-preview', 'dense')
  const at = datetime()
  const name = element('strong')
  const terms = element('p', 'shop-studio-preview-terms')
  terms.setAttribute('role', 'status')
  const art = createShopStudioArtwork()
  preview.setAttribute('aria-label', 'Storefront preview')
  const sample = element('div', 'shop-studio-sample')
  const caption = element('div')
  caption.append(name, terms)
  sample.append(art.element, caption)
  const time = labeledInput('Preview time (UTC)', at)
  time.classList.add('shop-studio-clock')
  time.append(element('small', 'admin-muted', 'Blank = now'))
  preview.append(sample, time)

  function update(key: ShopKey, config: ShopConfig | undefined) {
    name.textContent = listingName(key)
    void art.show(key)
    if (!config) {
      terms.textContent = 'Check the price, exchange rate and UTC dates.'
      return
    }
    const now = previewInstant(at)
    terms.textContent = now === undefined ? 'Enter a valid UTC preview time.' : previewTerms(config, now)
  }

  return { element: preview, update, dispose: art.dispose }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Shop terms are unavailable.'
}

function readWorkspace(value: unknown): ShopConfigWorkspace {
  const workspace = decodeShopConfigWorkspace(value)
  if (!workspace) throw new Error('Invalid shop terms response. Refresh to retry.')
  return workspace
}

function createWorkspaceView(publish: () => Promise<void>, discard: () => Promise<void>) {
  const root = element('div', 'shop-studio')
  const status = element('p', 'admin-status', 'Loading live terms…')
  status.setAttribute('role', 'status')
  const actions = element('div', 'shop-studio-actions')
  const form = element('div', 'shop-studio-form')
  const history = element('div')
  const preview = createPreview()
  const save = button('Publish changes', 'shop-studio-publish', () => { void publish() }, 'tf-menu-action tf-menu-action--primary')
  const reload = button('Discard draft', 'shop-studio-discard', () => {
    if (window.confirm('Discard your unsaved changes and reload live shop terms?')) void discard()
  }, 'tf-menu-action')
  actions.append(reload, save)
  root.append(form, status, actions, history)
  return { root, status, actions, form, history, preview, save, reload }
}

function confirmPublication(base: ShopConfig, draft: ShopConfig): boolean {
  const changes = listingChanges(base, draft).length
  const rate = base.rate !== draft.rate ? ` The exchange rate will be ${draft.rate} coins per SR can.` : ''
  return window.confirm(`Publish revision ${base.revision + 1} with changes to ${changes} listings?${rate}`)
}

export function createShopWorkspace(request: Request, validSession: () => boolean) {
  const { root, status, actions, form, history, preview, save, reload } = createWorkspaceView(publish, () => refresh(true))
  let base: ShopConfig | undefined
  let editor: ReturnType<typeof createEditor> | undefined
  let busy = false
  let stale = false
  let dirty = false
  let disposed = false
  syncControls()

  function active() { return validSession() && !disposed }
  function syncControls() {
    actions.hidden = !base
    save.disabled = busy || stale || !dirty
    reload.hidden = !dirty
    reload.disabled = busy
    if (editor) editor.fields.disabled = busy
  }

  function edit() {
    dirty = true
    if (!stale) status.textContent = 'Unpublished changes'
    syncControls()
  }

  function apply(workspace: ShopConfigWorkspace) {
    base = workspace.config
    dirty = false
    stale = false
    const previous = editor?.current()?.key
    editor = createEditor(base, preview, edit)
    form.replaceChildren(editor.fields)
    history.replaceChildren(createHistory(workspace.history))
    editor.restore(previous)
    status.textContent = `Live revision ${base.revision}`
  }

  function considerLive(workspace: ShopConfigWorkspace) {
    if (!dirty) { apply(workspace); return }
    history.replaceChildren(createHistory(workspace.history))
    if (base?.revision !== workspace.config.revision) {
      stale = true
      status.textContent = new ShopConfigConflict().message
    }
  }

  async function updateWorkspace(load: () => Promise<unknown>, accept: (workspace: ShopConfigWorkspace) => void): Promise<void> {
    busy = true
    syncControls()
    try {
      const workspace = readWorkspace(await load())
      if (active()) accept(workspace)
    } catch (error) {
      if (!active()) return
      if (error instanceof ShopConfigConflict) stale = true
      status.textContent = errorMessage(error)
    } finally {
      busy = false
      syncControls()
    }
  }

  async function refresh(discard = false): Promise<void> {
    if (!active() || busy) return
    return updateWorkspace(request, discard ? apply : considerLive)
  }

  async function publish(): Promise<void> {
    if (!active() || busy || stale || !dirty || !base || !editor) return
    const draft = editor.read()
    if (!draft) {
      status.textContent = editor.revealInvalid()
      return
    }
    if (!confirmPublication(base, draft)) return
    const payload = { expectedRevision: base.revision, rate: draft.rate, listings: draft.listings }
    return updateWorkspace(() => request(payload), apply)
  }

  return { element: root, refresh, dispose: () => { disposed = true; preview.dispose() } }
}
