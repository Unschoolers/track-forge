import type { CloudProgressPort, PublicTrackFilters, PublicTrackListing, PublicTrackSort } from '@/application/progression/cloudProgress'

/** Cursor history belongs to the catalog query; a failed load does not advance it. */
export class MarketCatalog {
  sort: PublicTrackSort = 'top'
  searchQuery = ''
  filters: PublicTrackFilters = {}
  creator: Pick<PublicTrackListing, 'trackId' | 'author'> | undefined
  cursor: string | undefined
  pageIndex = 0
  private pageStarts: (string | undefined)[] = [undefined]
  readonly items: PublicTrackListing[] = []

  constructor(private readonly listPublicTracks: NonNullable<CloudProgressPort['listPublicTracks']>,
    private readonly current: () => boolean, private readonly status: HTMLElement) {}

  async load(next?: string): Promise<void> {
    const page = await this.listPublicTracks(next, this.sort, this.searchQuery, { kind: 'all', ...this.filters, ...(this.creator ? { creatorOf: this.creator.trackId } : {}) })
    if (!this.current()) throw new Error('Account or screen changed.')
    this.items.splice(0, this.items.length, ...page.items)
    this.cursor = page.cursor
    this.status.textContent = this.items.length ? '' : this.emptyMessage()
  }

  private emptyMessage(): string {
    if (this.cursor) return 'No tracks on this page. Tap Next to continue.'
    return this.searchQuery ? 'No tracks or creators match your search.' : 'No public tracks yet.'
  }

  resetCatalog(): void {
    this.cursor = undefined
    this.resetPagination()
    this.items.length = 0
  }

  resetPagination(): void {
    this.pageIndex = 0
    this.pageStarts = [undefined]
  }

  async refresh(): Promise<void> {
    await this.load()
    this.resetPagination()
  }

  async previous(): Promise<boolean> {
    if (this.pageIndex === 0) return false
    await this.load(this.pageStarts[this.pageIndex - 1])
    this.pageIndex--
    return true
  }

  async next(): Promise<boolean> {
    if (!this.cursor) return false
    const next = this.cursor
    await this.load(next)
    this.pageStarts = [...this.pageStarts.slice(0, this.pageIndex + 1), next]
    this.pageIndex++
    return true
  }

  async acceptVote(updated: PublicTrackListing): Promise<void> {
    const index = this.items.findIndex(candidate => candidate.trackId === updated.trackId)
    if (index >= 0) this.items[index] = updated
    if (this.sort === 'top') await this.refresh()
    else this.status.textContent = ''
  }
}
