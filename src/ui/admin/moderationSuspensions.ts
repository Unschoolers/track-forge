import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { adminTime } from './adminTime'

const CREATOR_REFERENCE_CHARS = 12

type RequestSuspensions = (body: Record<string, unknown>) => Promise<unknown>
type Trail = readonly (string | undefined)[]

interface Suspension { creatorKey: string; revision: string; suspendedAt: number }
interface SuspensionPage { items: Suspension[]; cursor?: string }

function isSuspension(value: unknown): value is Suspension {
  if (!value || typeof value !== 'object' || !('creatorKey' in value) || !('revision' in value) || !('suspendedAt' in value)) return false
  return typeof value.creatorKey === 'string' && /^[a-f0-9]{64}$/.test(value.creatorKey) &&
    typeof value.revision === 'string' && typeof value.suspendedAt === 'number'
}

function suspensionPage(value: unknown): SuspensionPage {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || !value.items.every(isSuspension))
    throw new Error('Suspended creators are unavailable.')
  const cursor = 'cursor' in value && typeof value.cursor === 'string' ? value.cursor : undefined
  return { items: value.items, ...(cursor ? { cursor } : {}) }
}

export function creatorLabel(creatorKey: string): string {
  return `Creator ${creatorKey.slice(0, CREATOR_REFERENCE_CHARS)}`
}

function suspensionRow(row: Suspension, reverse: () => void): HTMLElement {
  const card = createUiSurface('article', 'admin-case', 'dense')
  const label = creatorLabel(row.creatorKey)
  const tools = element('div', 'admin-actions')
  const start = button('Reverse suspension', 'admin-suspension-start', confirm, 'tf-menu-action')
  start.setAttribute('aria-label', `Reverse suspension for ${label}`)
  function reset() {
    tools.replaceChildren(start)
    start.focus()
  }
  function confirm() {
    const confirmButton = button('Confirm reversal', 'admin-suspension-confirm', reverse, 'tf-menu-action button-danger')
    confirmButton.setAttribute('aria-label', `Confirm reversal for ${label}`)
    tools.replaceChildren(element('p', '', `Reverse the suspension for ${label}? Individually hidden tracks and Cup results stay hidden.`),
      confirmButton, button('Cancel', 'admin-suspension-cancel', reset, 'tf-menu-action'))
    confirmButton.focus()
  }
  tools.append(start)
  card.append(element('strong', '', label), adminTime(row.suspendedAt), tools)
  return card
}

class Suspensions {
  readonly disclosure = element('details')
  private readonly summary = element('summary', '', 'Suspended creators')
  private readonly message = statusText('admin-status')
  private readonly rows = element('div', 'admin-list')
  private readonly navigation = element('div', 'admin-actions')
  private busy = false
  private loaded = false

  constructor(private readonly request: RequestSuspensions, private readonly current: () => boolean) {
    this.disclosure.append(this.summary, this.message, this.rows, this.navigation)
    this.disclosure.addEventListener('toggle', () => {
      if (this.disclosure.open && !this.loaded) void this.load([undefined])
    })
  }

  private begin(text: string): boolean {
    if (this.busy || !this.current()) return false
    this.busy = true
    this.message.textContent = text
    this.rows.replaceChildren()
    this.navigation.replaceChildren()
    return true
  }

  private async load(trail: Trail, notice?: string): Promise<void> {
    if (!this.begin(notice ?? 'Loading suspended creators…')) return
    this.loaded = true
    const cursor = trail.at(-1)
    try {
      const page = suspensionPage(await this.request({ action: 'list-suspensions', ...(cursor ? { cursor } : {}) }))
      if (this.current()) this.show(page, trail, notice)
    } catch (error) {
      if (this.current()) this.fail(error, trail, notice)
    } finally { this.busy = false }
  }

  private show(page: SuspensionPage, trail: Trail, notice?: string): void {
    this.message.textContent = notice ?? (page.items.length ? `Page ${trail.length}` : 'No suspended creators on this page.')
    for (const row of page.items) this.rows.append(suspensionRow(row, () => { void this.reverse(row, trail) }))
    if (trail.length > 1) this.navigation.append(button('Previous page', 'admin-suspensions-prev',
      () => { void this.load(trail.slice(0, -1)) }, 'tf-menu-action'))
    if (page.cursor) this.navigation.append(button('Next page', 'admin-suspensions-next',
      () => { void this.load([...trail, page.cursor]) }, 'tf-menu-action'))
    this.navigation.append(button('Refresh suspended creators', 'admin-suspensions-refresh',
      () => { void this.load([undefined]) }, 'tf-menu-action'))
  }

  private async reverse(row: Suspension, trail: Trail): Promise<void> {
    const label = creatorLabel(row.creatorKey)
    if (!this.begin(`Reversing suspension for ${label}…`)) return
    this.summary.focus()
    try {
      await this.request({ action: 'unsuspend-creator', creatorKey: row.creatorKey, revision: row.revision })
    } catch (error) {
      if (this.current()) this.fail(error, trail)
      return
    } finally { this.busy = false }
    if (this.current()) await this.load(trail, `Suspension reversed for ${label}.`)
  }

  private fail(error: unknown, trail: Trail, notice?: string): void {
    const detail = error instanceof Error ? error.message : 'Suspended creators are unavailable.'
    this.message.textContent = notice ? `${notice} ${detail}` : detail
    this.navigation.append(button('Reload suspended creators', 'admin-suspensions-reload',
      () => { void this.load(trail) }, 'tf-menu-action'))
  }
}

export function createSuspensionDisclosure(request: RequestSuspensions, current: () => boolean): HTMLElement {
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(new Suspensions(request, current).disclosure)
  return section
}
