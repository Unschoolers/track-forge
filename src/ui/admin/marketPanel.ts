import { adminTime } from './adminTime'
import { button, createUiSurface, element } from '@/ui/dom'
import './market.css'
import { adminSuccess } from './adminFeedback'

interface MarketItem { trackId: string; revision: string; name: string; author: string; publishedAt: number; shortCode?: string; score: number; hidden: boolean }
interface MarketPage { items: MarketItem[]; cursor?: string }
type Request = (body?: Record<string, unknown>) => Promise<unknown>
export interface MarketPanelElement extends HTMLElement { refresh(): Promise<void> }

function marketSearch(onClear: (previous: string) => void) {
  const form = element('form', 'admin-market-toolbar')
  form.setAttribute('role', 'search')
  const search = element('input', 'admin-market-search')
  search.type = 'search'; search.maxLength = 128; search.placeholder = 'Search track or creator'
  search.setAttribute('aria-label', 'Search public tracks or creators')
  const submit = button('Search', 'admin-market-search-submit', () => undefined, 'tf-menu-action')
  submit.type = 'submit'
  const clear = button('Clear', 'admin-market-search-clear', () => {
    const previous = search.value
    search.value = ''
    onClear(previous)
  }, 'tf-menu-action')
  clear.type = 'button'
  const searchActions = element('div', 'admin-market-search-actions')
  searchActions.append(submit, clear)
  form.append(search, searchActions)
  return { form, search }
}

/** Owner-only, metadata-first catalog review; inspection is fetched only on demand. */
export function createMarketPanel(request: Request, isCurrent: () => boolean, preview?: (content: string, target: HTMLElement) => Promise<void>): MarketPanelElement {
  const root = createUiSurface('section', 'admin-marketplace', 'dense')
  const feedback = element('div', 'admin-market-feedback')
  const { form, search } = marketSearch(previous => {
    void load(undefined, 'reset', '')
    if (!previous) return
    adminSuccess(feedback, 'Search cleared.', () => {
      search.value = previous
      void load(undefined, 'reset', previous.trim())
      search.focus()
    })
  })
  const results = element('div', 'admin-market-list')
  results.setAttribute('aria-label', 'Published tracks')
  results.setAttribute('role', 'list')
  const pagination = element('nav', 'admin-market-pagination')
  pagination.setAttribute('aria-label', 'Marketplace pages')
  pagination.hidden = true
  const pageLabel = element('span', 'admin-market-page-label', 'Page 1')
  const previous = button('Previous', 'admin-market-previous', () => { const back = pageHistory.at(-1); if (pageHistory.length) void load(back, 'previous') }, 'tf-menu-action')
  previous.type = 'button'
  previous.disabled = true
  const nextButton = button('Next', 'admin-market-next', () => { if (cursor) void load(cursor, 'next') }, 'tf-menu-action')
  nextButton.type = 'button'
  pagination.append(previous, pageLabel, nextButton)
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  root.append(form, feedback, status, results, pagination)
  let cursor: string | undefined
  let pageCursor: string | undefined
  let pageHistory: (string | undefined)[] = []
  let pageNumber = 1
  let query = ''
  const inspect = marketInspector(request, isCurrent, preview)
  let sequence = 0
  const load = async (next?: string, navigation: 'next' | 'previous' | 'reset' | 'none' = 'none', requestedQuery = query) => {
    const ticket = ++sequence
    status.textContent = 'Loading marketplace…'
    try {
      const page = await request({ action: 'list', q: requestedQuery, ...(next ? { cursor: next } : {}) }) as MarketPage
      if (!isCurrent() || ticket !== sequence) return
      if (navigation === 'next') pageHistory.push(pageCursor)
      if (navigation === 'previous') pageHistory.pop()
      if (navigation === 'reset') pageHistory = []
      pageCursor = next
      query = requestedQuery
      cursor = page.cursor
      pageNumber = pageHistory.length + 1
      renderMarketPage(results, page, inspect)
      pagination.hidden = !cursor && !pageHistory.length
      previous.disabled = pageHistory.length === 0
      nextButton.disabled = !cursor
      pageLabel.textContent = `Page ${pageNumber}`
      status.textContent = `${page.items.length} publication${page.items.length === 1 ? '' : 's'} shown.`
    } catch (error) {
      if (isCurrent() && ticket === sequence) status.textContent = error instanceof Error ? error.message : 'Marketplace unavailable.'
    }
  }
  function dismissUndo() { feedback.replaceChildren() }
  search.addEventListener('input', dismissUndo)
  form.addEventListener('submit', event => { event.preventDefault(); dismissUndo(); void load(undefined, 'reset', search.value.trim()) })
  void load()
  const panel = root as MarketPanelElement
  panel.refresh = () => load(pageCursor)
  return panel
}

function renderMarketPage(results: HTMLElement, page: MarketPage, inspect: Parameters<typeof renderMarketItem>[1]): void {
  results.replaceChildren()
  if (!page.items.length) results.append(element('p', 'admin-empty', 'No published tracks found.'))
  for (const item of page.items) results.append(renderMarketItem(item, inspect))
}

function renderMarketItem(item: MarketItem, inspect: (item: MarketItem, target: HTMLElement, detail: HTMLDetailsElement) => Promise<void>): HTMLElement {
  const card = createUiSurface('article', 'admin-market-row', 'dense')
  card.setAttribute('role', 'listitem')
  card.append(marketIdentity(item), marketMetadata(item), inspectionDetails(item, inspect))
  return card
}

function marketIdentity(item: MarketItem): HTMLElement {
  const identity = element('div', 'admin-market-identity')
  identity.append(element('h2', 'admin-market-title', item.name), element('p', 'admin-market-author', item.author))
  return identity
}

function marketMetadata(item: MarketItem): HTMLElement {
  const metadata = element('div', 'admin-market-metadata')
  const date = adminTime(item.publishedAt)
  date.classList.add('admin-market-date')
  metadata.append(element('span', 'admin-market-code', item.shortCode ?? 'No code'), date, element('span', 'admin-market-score', `Score ${item.score}`))
  if (item.hidden) metadata.append(element('span', 'admin-market-hidden', 'Hidden'))
  return metadata
}

function inspectionDetails(item: MarketItem, inspect: (item: MarketItem, target: HTMLElement, detail: HTMLDetailsElement) => Promise<void>): HTMLElement {
  const detail = element('details', 'admin-market-inspection')
  const body = element('div')
  detail.append(element('summary', '', 'Inspect publication'), body)
  detail.addEventListener('toggle', () => {
    if (detail.open && detail.dataset.loaded !== 'true') void inspect(item, body, detail)
  })
  return detail
}

function marketInspector(request: Request, isCurrent: () => boolean, preview?: (content: string, target: HTMLElement) => Promise<void>) {
  const inspect = async (item: MarketItem, target: HTMLElement, detail: HTMLDetailsElement) => {
    detail.dataset.loaded = 'true'
    target.replaceChildren(element('p', 'admin-muted', 'Loading current publication…'))
    try {
      const value = await request({ action: 'inspect', trackId: item.trackId, revision: item.revision })
      if (!isCurrent()) return
      const payload = value as { name?: string; author?: string; content?: string }
      if (payload.content && preview) {
        target.replaceChildren()
        await preview(payload.content, target)
        return
      }
      target.replaceChildren(element('h3', '', payload.name ?? item.name), element('p', 'admin-muted', payload.author ?? item.author))
      if (payload.content) {
        const pre = element('pre', 'admin-market-source', payload.content)
        pre.tabIndex = 0
        target.append(pre)
      }
    } catch (error) {
      if (!isCurrent()) return
      detail.dataset.loaded = 'false'
      const message = error instanceof Error ? error.message : 'Inspection unavailable.'
      const retry = button('Retry inspection', 'admin-market-inspect-retry', () => { void inspect(item, target, detail) }, 'tf-menu-action')
      target.replaceChildren(element('p', 'admin-muted', message), retry)
    }
  }
  return inspect
}
