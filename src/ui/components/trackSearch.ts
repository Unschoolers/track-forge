import { MAX_MARKETPLACE_SEARCH_CHARS } from '@/domain/track/trackDiscovery'
import { element } from '@/ui/dom'
import { iconAction } from './trackActionButton'

type SearchOptions =
  | { source: 'library'; query: string; open: boolean }
  | { source: 'market'; row: HTMLElement; isBusy: () => boolean }

/** Both catalogs share focus and disclosure behavior. Each owns when it runs a query. */
export function createTrackSearch(options: SearchOptions, clear: () => void) {
  const search = element('input', 'track-library-search')
  search.type = 'search'
  search.id = options.source === 'library' ? 'track-library-search' : 'market-search'
  search.dataset.action = `${options.source}-search-input`
  const local = options.source === 'library'
  search.placeholder = local ? 'Track, creator or code' : 'Search name, creator, or code'
  search.setAttribute('aria-label', local ? 'Search tracks' : 'Search public tracks')
  if (local) search.value = options.query
  else search.maxLength = MAX_MARKETPLACE_SEARCH_CHARS
  const openLabel = local ? 'Open search' : 'Search tracks'
  const toggle = iconAction(openLabel, 'search', `${options.source}-search-toggle`, () => {
    if (!local && options.isBusy()) return
    if (!search.hidden) return close()
    setOpen(true)
    search.focus()
  }, 'track-library-search-toggle')
  if (local) toggle.classList.remove('track-mini-button')
  toggle.setAttribute('aria-controls', search.id)
  function close() {
    setOpen(false)
    search.value = ''
    clear()
    toggle.focus()
  }
  function setOpen(open: boolean) {
    search.hidden = !open
    if (options.source === 'market') options.row.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    toggle.title = open ? 'Close search' : openLabel
    toggle.setAttribute('aria-label', toggle.title)
  }
  setOpen(local && options.open)
  search.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    if (local) close()
    else toggle.click()
  })
  return { search, toggle }
}
