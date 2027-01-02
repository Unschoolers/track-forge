import { adminTime } from './adminTime'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import './market.css'
import { adminSuccess } from './adminFeedback'
import { adminIcon } from './adminIcons'

interface MarketItem { trackId: string; revision: string; name: string; author: string; publishedAt: number; shortCode?: string; score: number; hidden: boolean }
interface MarketPage { items: MarketItem[]; cursor?: string }
type MarketNavigation = 'next' | 'previous' | 'reset' | 'none'
type Request = (body?: Record<string, unknown>) => Promise<unknown>
export interface MarketPanelElement extends HTMLElement { refresh(): Promise<void> }

function marketSearch(feedback: HTMLElement, appliedQuery: () => string, runSearch: (query: string) => void) {
  const form = element('form', 'admin-market-toolbar')
  form.setAttribute('role', 'search')
  const search = element('input', 'admin-market-search')
  search.type = 'search'; search.maxLength = 128; search.placeholder = 'Search track or creator'
  search.setAttribute('aria-label', 'Search public tracks or creators')
  const submit = button('Search', 'admin-market-search-submit', () => undefined, 'tf-menu-action tf-menu-action--primary')
  submit.type = 'submit'
  const clear = button('Clear', 'admin-market-search-clear', () => {
    const previous = search.value || appliedQuery()
    search.value = ''
    runSearch('')
    updateClear()
    search.focus()
    if (!previous) return
    adminSuccess(feedback, 'Search cleared.', () => {
      search.value = previous
      updateClear()
      runSearch(previous.trim())
      search.focus()
    })
  }, 'tf-menu-action')
  clear.hidden = true
  function updateClear() { clear.hidden = !search.value && !appliedQuery() }
  search.addEventListener('input', () => {
    updateClear()
    feedback.replaceChildren()
  })
  form.addEventListener('submit', event => {
    event.preventDefault()
    feedback.replaceChildren()
    runSearch(search.value.trim())
  })
  form.append(search, submit, clear)
  return { form, updateClear }
}

/** Owner-only, metadata-first catalog review; inspection is fetched only on demand. */
export function createMarketPanel(request: Request, isCurrent: () => boolean, preview?: (content: string, target: HTMLElement) => Promise<void>): MarketPanelElement {
  const root = createUiSurface('section', 'admin-marketplace', 'dense')
  const feedback = element('div', 'admin-market-feedback')
  const { form, updateClear } = marketSearch(feedback, () => query, value => { void load(undefined, 'reset', value) })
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
  const status = statusText('admin-muted')
  const retry = button('Retry', 'admin-market-retry', () => { void retryLoad() }, 'tf-menu-action')
  retry.hidden = true
  root.append(form, feedback, status, retry, results, pagination)
  let cursor: string | undefined
  let pageCursor: string | undefined
  let pageHistory: (string | undefined)[] = []
  let query = ''
  const inspect = marketInspector(request, isCurrent, preview)
  let sequence = 0
  function applyPage(page: MarketPage, next: string | undefined, navigation: MarketNavigation, requestedQuery: string) {
    if (navigation === 'next') pageHistory.push(pageCursor)
    if (navigation === 'previous') pageHistory.pop()
    if (navigation === 'reset') pageHistory = []
    pageCursor = next
    query = requestedQuery
    updateClear()
    cursor = page.cursor
    renderMarketPage(results, page, inspect)
    pagination.hidden = !cursor && !pageHistory.length
    previous.disabled = pageHistory.length === 0
    nextButton.disabled = !cursor
    pageLabel.textContent = `Page ${pageHistory.length + 1}`
    status.textContent = `${page.items.length} publication${page.items.length === 1 ? '' : 's'} shown.`
  }
  let retryLoad: () => Promise<void>
  const load = async (next?: string, navigation: MarketNavigation = 'none', requestedQuery = query) => {
    const ticket = ++sequence
    retry.hidden = true
    results.hidden = pagination.hidden = true
    retryLoad = () => load(next, navigation, requestedQuery)
    status.textContent = 'Loading marketplace…'
    try {
      const page = await request({ action: 'list', q: requestedQuery, ...(next ? { cursor: next } : {}) }) as MarketPage
      if (!isCurrent() || ticket !== sequence) return
      applyPage(page, next, navigation, requestedQuery)
      results.hidden = false
    } catch (error) {
      if (!isCurrent() || ticket !== sequence) return
      results.replaceChildren()
      retry.hidden = false
      status.textContent = error instanceof Error ? error.message : 'Marketplace unavailable.'
    }
  }
  void load()
  const panel = root as MarketPanelElement
  panel.refresh = () => retry.hidden ? load(pageCursor) : retryLoad()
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
  card.append(inspectionDetails(item, inspect))
  return card
}

function marketSummary(item: MarketItem): HTMLElement {
  const summary = element('summary', 'admin-market-summary')
  const identity = element('span', 'admin-market-identity')
  const heading = element('span', 'admin-market-heading')
  heading.append(element('strong', 'admin-market-title', item.name), element('span', 'admin-market-code', item.shortCode ?? 'No code'))
  const metadata = element('span', 'admin-market-metadata')
  metadata.append(element('span', 'admin-market-author', item.author), element('span', 'admin-market-score', `Score ${item.score}`))
  if (item.hidden) metadata.append(element('span', 'admin-market-hidden', 'Hidden'))
  identity.append(heading, metadata)
  const chevron = adminIcon('next')
  chevron.classList.add('admin-market-chevron')
  summary.append(element('span', 'admin-sr-only', 'Inspect publication'), identity, chevron)
  return summary
}

function inspectionDetails(item: MarketItem, inspect: (item: MarketItem, target: HTMLElement, detail: HTMLDetailsElement) => Promise<void>): HTMLElement {
  const detail = element('details', 'admin-market-inspection')
  const expanded = element('div', 'admin-market-expanded')
  const date = element('div', 'admin-market-date')
  date.append(element('span', '', 'Published'), adminTime(item.publishedAt))
  const body = element('div', 'admin-market-preview')
  expanded.append(date, body)
  detail.append(marketSummary(item), expanded)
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
