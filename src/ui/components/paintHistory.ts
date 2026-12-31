import { GAME_NAME, PASS_NAME } from '@/domain/gameBrand'
import { PAINT_COLORS, PAINT_IDS, paintOwner, paintRarity } from '@/domain/progression/carPaint'
import type { PaintHistoryPage, PaintTransaction } from '@/domain/progression/paintTransaction'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { button, element } from '@/ui/dom'

type LoadHistory = (before?: number, signal?: AbortSignal) => Promise<PaintHistoryPage>

function transactionLabel(tx: PaintTransaction): string {
  switch (tx.type) {
    case 'opening-balance': return tx.legacyImported ? 'Opening balance · legacy import' : 'Opening balance'
    case 'paint-purchase': return 'Paint unlocked'
    case 'paint-conversion': return 'Paint converted'
    case 'shop-sale': return tx.shopSale ? `Paint sold · +${tx.shopSale.credited} coins` : 'Paint sold'
    case 'driver-level-reward': return tx.driverLevels ? `Driver level ${tx.driverLevels.to}` : 'Driver level reward'
    case 'live-event-reward': return tx.sourceId.startsWith('event:forge:') ? `${PASS_NAME} wheel` : 'Live challenge reward'
    case 'inbox-gift': return `${GAME_NAME} gift`
    case 'quest-reward': {
      const parts = tx.sourceId.split(':')
      return `${parts[1] === 'weekly' ? 'Weekly' : 'Daily'} mission · ${parts[3] ?? 'reward'}`
    }
  }
}

function transactionRow(tx: PaintTransaction): HTMLElement {
  const row = element('article', 'paint-history-row')
  row.dataset.transactionId = tx.id
  const total = PAINT_IDS.reduce((sum, color) => sum + (tx.delta[color] ?? 0), 0)
  const heading = element('div', 'paint-history-row-heading')
  heading.append(element('strong', undefined, transactionLabel(tx)),
    element('strong', total < 0 ? 'paint-history-debit' : 'paint-history-credit', (total > 0 ? '+' : '') + total))
  const date = element('time', 'modal-subtitle', new Date(tx.timestamp).toLocaleString())
  date.dateTime = new Date(tx.timestamp).toISOString()
  const colors = element('div', 'paint-history-colors')
  for (const color of PAINT_IDS) {
    const count = tx.delta[color]
    if (!count) continue
    const chip = element('span', 'paint-history-color')
    chip.append(createSprayCanIcon(color), element('span', undefined, `${PAINT_COLORS[color].label} ${count > 0 ? '+' : ''}${count} · ${paintRarity(paintOwner(color), color)}`))
    colors.append(chip)
  }
  row.append(heading, date, colors)
  return row
}

/** Preserve older loaded pages when the new head overlaps them. A gap requires
 * restarting from the new cursor rather than pretending the ledger is contiguous. */
function mergePaintPage(list: HTMLElement, page: PaintHistoryPage): boolean {
  const existing = new Set([...list.children].map(row => (row as HTMLElement).dataset.transactionId))
  if (!page.items.some(tx => existing.has(tx.id))) return false
  const additions = page.items.filter(tx => !existing.has(tx.id)).map(transactionRow)
  list.prepend(...additions)
  return true
}

/** Fetch only when opened, with one request at a time and a bounded page. */
export function createPaintHistory(load: LoadHistory, close: () => void, backLabel = 'Back to collection', embedded = false): { root: HTMLElement; dispose: () => void; refresh: () => void } {
  const root = element('section', 'paint-history')
  root.setAttribute('aria-label', 'Paint transaction history')
  const list = element('div', 'paint-history-list')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  let cursor: number | undefined
  let loaded = false
  let refreshing = false
  let pending: AbortController | undefined
  let disposed = false
  const more = button('Load history', 'paint-history-more', () => { void next() }, 'button')
  const back = button(backLabel, 'paint-history-back', close, 'button')
  function applyPage(page: PaintHistoryPage, reset: boolean): void {
    const retained = reset && mergePaintPage(list, page)
    if (!retained) {
      if (reset) list.replaceChildren()
      for (const tx of page.items) list.append(transactionRow(tx))
      cursor = page.nextBefore
    }
    refreshing = false
    loaded = true
    status.textContent = list.childElementCount ? '' : 'No transactions yet.'
    more.hidden = cursor === undefined
    more.textContent = 'Load older'
  }
  async function next(): Promise<void> {
    if (disposed || pending || (!refreshing && loaded && cursor === undefined)) return
    const reset = refreshing
    const controller = new AbortController()
    pending = controller
    status.textContent = 'Loading transactions…'
    more.disabled = true
    more.hidden = false
    try {
      const page = await load(reset ? undefined : cursor, controller.signal)
      if (disposed || controller.signal.aborted) return
      applyPage(page, reset)
    } catch (error) {
      if (!disposed && !controller.signal.aborted) {
        status.textContent = error instanceof Error ? error.message : 'Could not load transactions.'
        more.textContent = 'Retry'
      }
    } finally {
      if (pending === controller) {
        pending = undefined
        if (!disposed) more.disabled = false
      }
    }
  }
  if (!embedded) root.append(back)
  root.append(element('h3', 'setup-label', embedded ? 'Paint transactions' : 'Transaction history'),
    element('p', 'modal-subtitle', 'Committed paint rewards, unlocks, conversions and sales, newest first.'), list, status, more)
  void next()
  return { root, refresh: () => {
    pending?.abort()
    pending = undefined
    refreshing = true
    void next()
  }, dispose: () => { disposed = true; pending?.abort() } }
}
