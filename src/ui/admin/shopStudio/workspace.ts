import { adminDialogs, reviewButton } from '../adminDialog'
import { studioRecovery } from '../studioRecovery'
import { sameShopKey, type ShopKey } from '@/domain/progression/shopCatalog'
import {
  decodeShopConfig, decodeShopConfigWorkspace, MAX_SHOP_RATE, resolveOffer, type ShopConfig, type ShopConfigWorkspace,
} from '@/domain/progression/shopOffers'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { createShopStudioArtwork } from './artwork'
import { createHistory, listingImpact } from './history'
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
  const terms = statusText('shop-studio-preview-terms')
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
  const status = statusText('admin-status', 'Loading live terms…')
  const actions = element('div', 'shop-studio-actions')
  const form = element('div', 'shop-studio-form')
  const history = element('div')
  const preview = createPreview()
  const save = button('Publish changes', 'shop-studio-publish', () => { void publish() }, 'tf-menu-action tf-menu-action--primary')
  const reload = reviewButton('Discard draft', 'shop-studio-discard', async () => {
    if (await adminDialogs.confirm('Discard your unsaved changes and reload live shop terms?', 'Discard draft')) void discard()
  }, 'tf-menu-action')
  actions.append(reload, save)
  root.append(form, status, actions, history)
  return { root, status, actions, form, history, preview, save, reload }
}

function confirmPublication(base: ShopConfig, draft: ShopConfig): Promise<boolean> {
  const changes = listingImpact(base, draft)
  if (base.rate !== draft.rate) changes.unshift(`Exchange rate · ${base.rate} → ${draft.rate} coins per SR can`)
  return adminDialogs.confirm(`Revision ${base.revision + 1} will update the live shop immediately.`, 'Publish changes', changes)
}

function matchesLive(draft: ShopConfig, live: ShopConfig): boolean {
  return draft.revision === live.revision && draft.listings.length === live.listings.length &&
    draft.listings.every(item => live.listings.some(listing => sameShopKey(item, listing)))
}

class ShopWorkspace {
  private readonly local = studioRecovery('shop')
  private readonly view = createWorkspaceView(() => this.publish(), () => this.discard())
  private base: ShopConfig | undefined
  private editor: ReturnType<typeof createEditor> | undefined
  private busy = false
  private stale = false
  private dirty = false
  private disposed = false

  constructor(private readonly request: Request, private readonly validSession: () => boolean) {
    this.view.form.before(this.local.notice)
    this.syncControls()
  }

  get element() { return this.view.root }

  private active() { return this.validSession() && !this.disposed }

  private syncControls() {
    const { actions, save, reload } = this.view
    actions.hidden = !this.base
    save.disabled = this.busy || this.stale || !this.dirty
    reload.hidden = !this.dirty
    reload.disabled = this.busy
    if (this.editor) this.editor.fields.disabled = this.busy
  }

  private edit() {
    this.dirty = true
    const draft = this.editor?.read()
    if (draft) this.local.save({ revision: draft.revision, rate: draft.rate, listings: draft.listings })
    if (!this.stale) this.view.status.textContent = 'Unpublished changes'
    this.syncControls()
  }

  private apply(workspace: ShopConfigWorkspace, draft?: ShopConfig) {
    const { form, history, preview, status } = this.view
    this.base = workspace.config
    this.dirty = Boolean(draft)
    this.stale = false
    const previous = this.editor?.current()?.key
    this.editor = createEditor(draft ?? this.base, preview, () => this.edit())
    form.replaceChildren(this.editor.fields)
    history.replaceChildren(createHistory(workspace.history))
    this.editor.restore(previous)
    status.textContent = draft ? 'Unpublished changes' : `Live revision ${this.base.revision}`
  }

  private async restoreCopy(value: unknown) {
    const draft = decodeShopConfig(value)
    if (!draft || draft.nextTransitionAt !== undefined || !this.active() || this.busy || this.dirty ||
        this.base?.revision !== draft.revision) return false
    let restored = false
    await this.updateWorkspace(this.request, workspace => {
      restored = matchesLive(draft, workspace.config)
      this.apply(workspace, restored ? draft : undefined)
    })
    return restored
  }

  private considerLive(workspace: ShopConfigWorkspace) {
    if (!this.dirty) {
      this.apply(workspace)
      this.local.offer(value => this.restoreCopy(value))
      return
    }
    this.view.history.replaceChildren(createHistory(workspace.history))
    if (this.base?.revision !== workspace.config.revision) {
      this.stale = true
      this.view.status.textContent = new ShopConfigConflict().message
    }
  }

  private async updateWorkspace(load: () => Promise<unknown>, accept: (workspace: ShopConfigWorkspace) => void): Promise<void> {
    this.busy = true
    this.syncControls()
    try {
      const workspace = readWorkspace(await load())
      if (this.active()) accept(workspace)
    } catch (error) {
      if (!this.active()) return
      if (error instanceof ShopConfigConflict) this.stale = true
      this.view.status.textContent = errorMessage(error)
    } finally {
      this.busy = false
      this.syncControls()
    }
  }

  async refresh(): Promise<void> {
    if (!this.active() || this.busy) return
    return this.updateWorkspace(this.request, workspace => this.considerLive(workspace))
  }

  private async discard(): Promise<void> {
    if (!this.active() || this.busy) return
    this.local.clear()
    return this.updateWorkspace(this.request, workspace => this.apply(workspace))
  }

  private canPublish() {
    return this.active() && !this.busy && !this.stale && this.dirty
  }

  private async publish(): Promise<void> {
    const { base, editor } = this
    if (!this.canPublish() || !base || !editor) return
    const draft = editor.read()
    if (!draft) {
      this.view.status.textContent = editor.revealInvalid()
      return
    }
    if (!await confirmPublication(base, draft) || !this.canPublish() || this.base !== base) return
    const payload = { expectedRevision: base.revision, rate: draft.rate, listings: draft.listings }
    return this.updateWorkspace(() => this.request(payload), workspace => {
      this.local.clear()
      this.apply(workspace)
    })
  }

  dispose() {
    this.disposed = true
    this.view.preview.dispose()
  }
}

export function createShopWorkspace(request: Request, validSession: () => boolean) {
  return new ShopWorkspace(request, validSession)
}
