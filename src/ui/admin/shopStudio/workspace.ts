import {
  decodeShopConfig, decodeShopConfigWorkspace, MAX_SHOP_RATE, resolveOffer, type ShopConfig, type ShopConfigWorkspace,
} from '@/domain/progression/shopOffers'
import { button, createUiSurface, element } from '@/ui/dom'
import { createShopStudioArtwork } from './artwork'
import { createHistory, listingChanges } from './history'
import { amountInput, createListingEditor, datetime, labeledInput, listingName, previewInstant, utcLabel } from './schedule'
import './shopStudio.css'

type Request = (body?: Record<string, unknown>) => Promise<unknown>

export class ShopConfigConflict extends Error {
  constructor() { super('Shop terms changed. Your draft is still here. Reload live terms to start a new draft.') }
}

function createEditor(initial: ShopConfig, onEdit: () => void) {
  const fields = createUiSurface('fieldset', 'shop-studio-editor', 'dense')
  const rate = amountInput(initial.rate, MAX_SHOP_RATE)
  const cards = element('div', 'shop-studio-listings')
  const listings = initial.listings.map(createListingEditor)
  cards.append(...listings.map(item => item.element))
  fields.append(element('legend', '', 'Draft terms'), labeledInput('Coins per eligible SR can', rate), cards)
  fields.addEventListener('input', onEdit)

  function read() {
    return decodeShopConfig({ revision: initial.revision, rate: rate.valueAsNumber, listings: listings.map(item => item.read()) })
  }
  return { fields, read }
}

function previewTerms(config: ShopConfig, index: number, at: number): string {
  const listing = config.listings[index]
  if (!listing) return 'Choose a listing to preview.'
  if (!listing.published) return 'Unpublished'
  const offer = resolveOffer(config, listing, at)
  if (!offer && listing.window && at < listing.window.startsAt) return `Scheduled for ${utcLabel(listing.window.startsAt)}`
  if (!offer) return 'Listing ended'
  const placement = offer.featured ? ' · Featured' : ''
  if (offer.salePrice !== undefined) return `On sale · ${offer.price} coins (base ${listing.price})${placement}`
  return `Available · ${offer.price} coins${placement}`
}

function createPreview() {
  const preview = createUiSurface('section', 'shop-studio-preview')
  const at = datetime()
  const listing = element('select', 'tf-menu-input')
  const terms = element('p', 'shop-studio-preview-terms')
  terms.setAttribute('role', 'status')
  const art = createShopStudioArtwork()
  preview.append(element('h2', '', 'Storefront preview'), labeledInput('Listing', listing),
    labeledInput('Preview time (UTC)', at), element('p', 'admin-muted', 'Leave the time blank to use the current time.'), art.element, terms)
  preview.hidden = true

  function update(config: ShopConfig | undefined) {
    if (!config) {
      terms.textContent = 'Check the draft prices and UTC windows.'
      return
    }
    const index = Math.max(0, listing.selectedIndex)
    const key = config.listings[index]
    if (key) void art.show(key)
    const now = previewInstant(at)
    terms.textContent = now === undefined ? 'Enter a valid UTC preview time.' : previewTerms(config, index, now)
  }

  function setListings(config: ShopConfig) {
    const index = listing.selectedIndex
    listing.replaceChildren(...config.listings.map(key => element('option', '', listingName(key))))
    listing.selectedIndex = Math.max(0, index)
    preview.hidden = false
    update(config)
  }
  return { element: preview, update, setListings, dispose: art.dispose }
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
  const form = element('div')
  const history = element('div')
  const preview = createPreview()
  const save = button('Publish changes', 'shop-studio-publish', () => { void publish() }, 'tf-menu-action tf-menu-action--primary')
  const reload = button('Discard draft and reload', 'shop-studio-discard', () => {
    if (window.confirm('Discard your unsaved changes and reload live shop terms?')) void discard()
  }, 'tf-menu-action')
  actions.append(save, reload)
  root.append(status, actions, preview.element, form, history)
  return { root, status, actions, form, history, preview, save, reload }
}

function confirmPublication(base: ShopConfig, draft: ShopConfig): boolean {
  const changes = listingChanges(base, draft).length
  const rate = base.rate !== draft.rate ? ` The exchange rate will be ${draft.rate} coins per SR can.` : ''
  return window.confirm(`Publish revision ${base.revision + 1} with changes to ${changes} listings?${rate}`)
}

export function createShopWorkspace(request: Request, validSession: () => boolean) {
  const { root, status, actions, form, history, preview, save, reload } = createWorkspaceView(publish, () => refresh(true))
  preview.element.addEventListener('input', showPreview)
  let base: ShopConfig | undefined
  let editor: ReturnType<typeof createEditor> | undefined
  let busy = false
  let stale = false
  let dirty = false
  let disposed = false
  syncControls()

  function active() { return validSession() && !disposed }
  function showPreview() { preview.update(editor?.read()) }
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
    showPreview()
  }

  function apply(workspace: ShopConfigWorkspace) {
    base = workspace.config
    dirty = false
    stale = false
    editor = createEditor(base, edit)
    form.replaceChildren(editor.fields)
    history.replaceChildren(createHistory(workspace.history))
    preview.setListings(base)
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
    if (!active() || busy || stale || !dirty || !base) return
    const draft = editor?.read()
    if (!draft) {
      status.textContent = 'Use whole positive prices and rates, enter both UTC dates for each window, and set the sale price below the base price.'
      return
    }
    if (!confirmPublication(base, draft)) return
    const payload = { expectedRevision: base.revision, rate: draft.rate, listings: draft.listings }
    return updateWorkspace(() => request(payload), apply)
  }

  return { element: root, refresh, dispose: () => { disposed = true; preview.dispose() } }
}
