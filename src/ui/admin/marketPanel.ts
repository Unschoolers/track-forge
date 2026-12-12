import { button, createUiSurface, element } from '@/ui/dom'

interface MarketItem { trackId: string; revision: string; name: string; author: string; publishedAt: number; shortCode?: string; score: number; hidden: boolean }
interface MarketPage { items: MarketItem[]; cursor?: string }
type Request = (body?: Record<string, unknown>) => Promise<unknown>
export interface MarketPanelElement extends HTMLElement { refresh(): Promise<void> }

/** Owner-only, metadata-first catalog review; inspection is fetched only on demand. */
export function createMarketPanel(request: Request, isCurrent: () => boolean, preview?: (content: string, target: HTMLElement) => Promise<void>): MarketPanelElement {
  const root = createUiSurface('section', 'admin-list', 'dense')
  const form = element('form', 'admin-actions')
  const search = element('input', 'admin-market-search')
  search.type = 'search'; search.maxLength = 128; search.placeholder = 'Search track or creator'
  search.setAttribute('aria-label', 'Search public tracks or creators')
  const submit = button('Search', 'admin-market-search-submit', () => undefined, 'tf-menu-action')
  submit.type = 'submit'
  form.append(search, submit)
  const results = element('div', 'admin-list')
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  root.append(form, status, results)
  let cursor: string | undefined
  let pageCursor: string | undefined
  let query = ''
  const inspect = async (item: MarketItem, target: HTMLElement, detail: HTMLDetailsElement) => {
    detail.dataset.loaded = 'true'
    target.replaceChildren(element('p', 'admin-muted', 'Loading current publication…'))
    try {
      const value = await request({ action: 'inspect', trackId: item.trackId, revision: item.revision })
      if (!isCurrent()) return
      const payload = value as { name?: string; author?: string; content?: string }
      target.replaceChildren(element('h3', '', payload.name ?? item.name), element('p', 'admin-muted', payload.author ?? item.author))
      if (payload.content) {
        if (preview) { await preview(payload.content, target); return }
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
  let sequence = 0
  const load = async (next?: string) => {
    const ticket = ++sequence
    pageCursor = next
    status.textContent = 'Loading marketplace…'
    try {
      const page = await request({ action: 'list', q: query, ...(next ? { cursor: next } : {}) }) as MarketPage
      if (!isCurrent() || ticket !== sequence) return
      cursor = page.cursor
      results.replaceChildren()
      if (!page.items.length) results.append(element('p', 'admin-empty', 'No published tracks found.'))
      for (const item of page.items) {
        const card = createUiSurface('article', 'admin-case', 'dense')
        card.append(element('h2', '', item.name), element('p', 'admin-muted', `${item.author} · ${item.shortCode ?? 'No code'} · ${item.score} votes${item.hidden ? ' · Hidden' : ''}`),
          element('p', 'admin-muted', new Date(item.publishedAt).toLocaleString()))
        const detail = element('details', 'admin-market-inspection')
        const summary = element('summary', '', 'Inspect publication')
        const body = element('div')
        detail.append(summary, body)
        detail.addEventListener('toggle', () => {
          if (detail.open && detail.dataset.loaded !== 'true') {
            void inspect(item, body, detail)
          }
        })
        card.append(detail)
        results.append(card)
      }
      if (cursor) results.append(button('Next page', 'admin-market-next', () => { void load(cursor) }, 'tf-menu-action'))
      status.textContent = `${page.items.length} publication${page.items.length === 1 ? '' : 's'} shown.`
    } catch (error) {
      if (isCurrent() && ticket === sequence) status.textContent = error instanceof Error ? error.message : 'Marketplace unavailable.'
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); query = search.value.trim(); cursor = undefined; pageCursor = undefined; void load() })
  void load()
  const panel = root as MarketPanelElement
  panel.refresh = () => load(pageCursor)
  return panel
}
