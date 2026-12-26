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
  const listings = initial.listings.map(createListingEditor)
  const issue = element('p', 'shop-studio-issue')
  issue.setAttribute('role', 'alert')
  let selected = -1
  fields.setAttribute('aria-label', 'Draft terms')
  fields.append(...listings.map(item => item.element), labeledInput('Coins per eligible SR can', rate))
  fields.addEventListener('input', () => {
    issue.remove()
    onEdit()
  })

  function read(items = listings) {
    return decodeShopConfig({ revision: initial.revision, rate: rate.valueAsNumber, listings: items.map(item => item.read()) })
  }

  function select(index: number) {
    const active = listings[index]
    if (index !== selected) {
      const previous = listings[selected]
      if (previous) previous.element.hidden = true
      if (active) active.element.hidden = false
      selected = index
    }
    return read(active ? [active] : [])
  }

  function revealInvalid(picker: HTMLSelectElement) {
    if (!read([])) {
      rate.focus()
      return `Check the exchange rate. Use a whole number from 1 to ${MAX_SHOP_RATE}.`
    }
    const index = listings.findIndex(item => !read([item]))
    const invalid = listings[index]
    if (!invalid) return 'Check the draft terms.'
    picker.selectedIndex = index
    select(index)
    invalid.reveal(issue)
    issue.scrollIntoView?.({ block: 'center' })
    return 'Unpublished changes'
  }
  return { fields, read, select, revealInvalid }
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
  const preview = createUiSurface('section', 'shop-studio-preview')
  const at = datetime()
  const listing = element('select', 'tf-menu-input')
  const terms = element('p', 'shop-studio-preview-terms')
  terms.setAttribute('role', 'status')
  const art = createShopStudioArtwork()
  preview.setAttribute('aria-label', 'Storefront preview')
  const sample = element('div', 'shop-studio-sample')
  sample.append(art.element, terms)
  const time = labeledInput('Preview time (UTC)', at)
  time.classList.add('shop-studio-clock')
  time.append(element('small', 'admin-muted', 'Blank = now'))
  preview.append(labeledInput('Listing', listing), sample, time)
  preview.hidden = true

  function update(editor: ReturnType<typeof createEditor>, base: ShopConfig) {
    const config = editor.select(listing.selectedIndex)
    const key = base.listings[listing.selectedIndex]
    if (key) void art.show(key)
    if (!config) {
      terms.textContent = 'Check the price, exchange rate and UTC dates.'
      return
    }
    const now = previewInstant(at)
    terms.textContent = now === undefined ? 'Enter a valid UTC preview time.' : previewTerms(config, now)
  }

  function setListings(config: ShopConfig) {
    const previous = listing.value
    listing.replaceChildren(...config.listings.map(key => element('option', '', listingName(key))))
    if (previous) listing.value = previous
    if (listing.selectedIndex < 0) listing.selectedIndex = 0
    preview.hidden = !config.listings.length
  }
  return { element: preview, listing, update, setListings, dispose: art.dispose }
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
  const workbench = element('div', 'shop-studio-workbench')
  const history = element('div')
  const preview = createPreview()
  const save = button('Publish changes', 'shop-studio-publish', () => { void publish() }, 'tf-menu-action tf-menu-action--primary')
  const reload = button('Discard draft', 'shop-studio-discard', () => {
    if (window.confirm('Discard your unsaved changes and reload live shop terms?')) void discard()
  }, 'tf-menu-action')
  actions.append(reload, save)
  workbench.append(preview.element, form)
  root.append(workbench, status, actions, history)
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
  function showPreview() { if (editor && base) preview.update(editor, base) }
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
    showPreview()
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
      status.textContent = editor.revealInvalid(preview.listing)
      showPreview()
      return
    }
    if (!confirmPublication(base, draft)) return
    const payload = { expectedRevision: base.revision, rate: draft.rate, listings: draft.listings }
    return updateWorkspace(() => request(payload), apply)
  }

  return { element: root, refresh, dispose: () => { disposed = true; preview.dispose() } }
}
