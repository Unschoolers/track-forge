import type { PublicTrackListing, PublicTrackSort } from '@/application/progression/cloudProgress'
import { button, createUiSurface, element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createMarketFilters, createMarketSearch } from './trackMarketFilters'
import type { ModalFrame } from './modalFrame'
import type { MarketCatalog } from './trackMarketCatalog'
import type { MarketOperationRunner } from './trackMarketOperations'

interface ToolbarOptions {
  readonly frame: ModalFrame
  readonly catalog: MarketCatalog
  readonly run: MarketOperationRunner
  readonly isBusy: () => boolean
  readonly current: () => boolean
}

export function createMarketToolbar({ frame, catalog, run, isBusy, current }: ToolbarOptions) {
  const toolbar = createUiSurface('div', 'market-toolbar')
  const tabs = element('div', 'market-sort')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', 'Sort public tracks')
  const changeCreator = (next: Pick<PublicTrackListing, 'trackId' | 'author'> | undefined) => {
    if (isBusy() || !current()) return
    catalog.creator = next
    catalog.resetCatalog()
    frame.body.scrollTop = 0
    run(() => catalog.load())
  }
  const clearCreator = createMenuAction('All creators', 'market-clear-creator', () => changeCreator(undefined))
  const creatorLabel = element('strong', 'market-creator-label')
  const creatorScope = element('div', 'market-creator-scope')
  creatorScope.append(creatorLabel, clearCreator)
  const changeSort = (next: PublicTrackSort) => {
    if (isBusy() || catalog.sort === next) return
    catalog.sort = next
    catalog.resetCatalog()
    run(() => catalog.load())
  }
  const top = button('Top', 'market-sort-top', () => changeSort('top'), 'setup-choice')
  const latest = button('New', 'market-sort-new', () => changeSort('new'), 'setup-choice')
  tabs.append(top, latest)
  const refresh = iconAction('Refresh circuits', 'refresh', 'market-list', () => run(async () => {
    await catalog.refresh()
  }), 'track-library-search-toggle')
  const pageLabel = element('span', 'market-page-label')
  const previous = createMenuAction('Previous', 'market-previous', () => run(async () => {
    if (await catalog.previous()) frame.body.scrollTop = 0
  }))
  const more = createMenuAction('Next', 'market-more', () => run(async () => {
    if (await catalog.next()) frame.body.scrollTop = 0
  }))
  const pagination = createUiSurface('nav', 'market-pagination')
  pagination.setAttribute('aria-label', 'Marketplace pages')
  pagination.append(previous, pageLabel, more)
  const search = createMarketSearch(next => {
    if (isBusy() || !current() || catalog.searchQuery === next) return
    catalog.searchQuery = next
    catalog.resetCatalog()
    run(() => catalog.load())
  }, () => isBusy())
  const filterControls = createMarketFilters(next => {
    if (isBusy() || !current() || JSON.stringify(catalog.filters) === JSON.stringify(next)) return
    catalog.filters = next
    catalog.resetCatalog()
    run(() => catalog.load())
  }, () => isBusy())
  toolbar.append(tabs, refresh, search.toggle, filterControls.toggle, search.row, filterControls.root)
  function update(): void {
    creatorScope.hidden = !catalog.creator
    creatorLabel.textContent = catalog.creator ? `Circuits by ${catalog.creator.author}` : ''
    clearCreator.disabled = isBusy()
    search.update(isBusy())
    filterControls.update(isBusy(), Object.keys(catalog.filters).length > 0)
    for (const [control, key] of [[top, 'top'], [latest, 'new']] as const) {
      control.classList.toggle('active', catalog.sort === key)
      control.setAttribute('aria-pressed', String(catalog.sort === key))
      control.disabled = isBusy()
    }
    refresh.disabled = isBusy()
    pagination.hidden = catalog.pageIndex === 0 && !catalog.cursor
    previous.disabled = isBusy() || catalog.pageIndex === 0
    more.disabled = isBusy() || !catalog.cursor
    pageLabel.textContent = `Page ${catalog.pageIndex + 1}`
  }
  return { toolbar, creatorScope, pagination, changeCreator, update }
}
