import type { QuestSnapshot } from '@/application/progression/questService'
import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import { MAX_HISTORY_RACES, type ProgressionHistory } from '@/domain/progression/progressionHistory'
import { createPaintHistory } from '@/ui/components/paintHistory'
import { collectibleHistoryRows, createHistoryGroup, progressionHistoryRows } from '@/ui/components/rewardHistoryRows'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

interface HistorySources {
  readonly paint: (before?: number, signal?: AbortSignal) => Promise<PaintHistoryPage>
  readonly progression?: ((signal?: AbortSignal) => Promise<ProgressionHistory>) | undefined
  readonly snapshot: QuestSnapshot
}

type Filter = 'all' | 'paint' | 'collectibles' | 'progression'
const FILTERS: Readonly<Record<Filter, string>> = { all: 'All', paint: 'Paint', collectibles: 'Collectibles', progression: 'XP & stars' }

function createProgressionSection(load: HistorySources['progression']) {
  const root = element('section', 'paint-history')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const list = element('div')
  let pending: AbortController | undefined
  let disposed = false
  const retry = createMenuAction('Retry', 'reward-history-retry', () => { void refresh() })
  retry.hidden = true
  async function refresh(): Promise<void> {
    if (!load || pending || disposed) return
    const controller = new AbortController()
    pending = controller
    status.textContent = 'Loading progression…'
    retry.hidden = true
    try {
      const history = await load(controller.signal)
      if (disposed || controller.signal.aborted) return
      list.replaceChildren(createHistoryGroup(progressionHistoryRows(history), 'No progression receipts yet.', 'reward-history-progression-more'))
      status.textContent = ''
    } catch (error) {
      if (disposed || controller.signal.aborted) return
      status.textContent = error instanceof Error ? error.message : 'Could not load progression history.'
      retry.hidden = false
    } finally {
      if (pending === controller) pending = undefined
    }
  }
  root.append(element('h3', 'setup-label', 'XP & stars'),
    element('p', 'modal-subtitle', `Up to ${MAX_HISTORY_RACES} recent Career race receipts and recorded Weekly Cup XP totals. Older race receipts may no longer be available.`),
    list, status, retry)
  if (load) void refresh()
  else status.textContent = 'Progression history is unavailable.'
  return { root, dispose: () => { disposed = true; pending?.abort() } }
}

/** Open on demand. Keep the existing paint cursor and group records by their real date semantics. */
export function createRewardHistory(sources: HistorySources, close: () => void, backLabel: string) {
  const root = element('section', 'paint-history')
  root.setAttribute('aria-label', 'Reward history')
  const back = createMenuAction(backLabel, 'paint-history-back', close)
  const filterBar = element('nav', 'garage-collection-toolbar')
  filterBar.setAttribute('aria-label', 'Reward type')
  const paint = createPaintHistory(sources.paint, close, backLabel, true)
  const progression = createProgressionSection(sources.progression)
  const collectibles = element('section', 'paint-history')
  collectibles.append(element('h3', 'setup-label', 'Collectibles'),
    element('p', 'modal-subtitle', 'Cup awards by event period, then owned collectibles without acquisition dates.'),
    createHistoryGroup(collectibleHistoryRows(sources.snapshot), 'No collectible rewards yet.', 'reward-history-collectibles-more'))
  const panels = { paint: element('div'), collectibles: element('div'), progression: element('div') }
  panels.paint.append(paint.root)
  panels.collectibles.append(collectibles)
  panels.progression.append(progression.root)
  const filters = new Map<Filter, HTMLButtonElement>()
  function select(filter: Filter): void {
    for (const [key, control] of filters) control.setAttribute('aria-pressed', String(key === filter))
    for (const [key, panel] of Object.entries(panels)) panel.hidden = filter !== 'all' && key !== filter
  }
  for (const filter of Object.keys(FILTERS) as Filter[]) {
    const control = createMenuAction(FILTERS[filter], `reward-history-filter-${filter}`, () => select(filter))
    filters.set(filter, control)
    filterBar.append(control)
  }
  root.append(back, element('h3', 'setup-label', 'Reward history'), filterBar,
    panels.paint, panels.collectibles, panels.progression)
  select('all')
  return { root, dispose: () => { paint.dispose(); progression.dispose() } }
}
