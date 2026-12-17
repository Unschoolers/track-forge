import type { QuestSnapshot } from '@/application/progression/questService'
import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import { MAX_HISTORY_RACES, type CollectibleHistoryMetadata, type ProgressionHistory } from '@/domain/progression/progressionHistory'
import { createPaintHistory } from '@/ui/components/paintHistory'
import { collectibleHistoryRows, createHistoryGroup, progressionHistoryRows } from '@/ui/components/rewardHistoryRows'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

interface HistorySources {
  readonly paint: (before?: number, signal?: AbortSignal) => Promise<PaintHistoryPage>
  readonly progression?: ((signal?: AbortSignal) => Promise<ProgressionHistory>) | undefined
  readonly snapshot: QuestSnapshot
}

type Filter = 'all' | 'paint' | 'collectibles' | 'progression'
const FILTERS: Readonly<Record<Filter, string>> = { all: 'All', paint: 'Paint', collectibles: 'Collectibles', progression: 'XP & stars' }

function createProgressionSection(load: HistorySources['progression'], onSources: (sources: CollectibleHistoryMetadata) => void) {
  const root = createUiSurface('section', 'paint-history', 'dense')
  const feedback = element('div', 'reward-history-feedback')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const group = createHistoryGroup([], 'No progression receipts yet.', 'reward-history-progression-more')
  group.root.hidden = true
  let pending: AbortController | undefined
  let disposed = false
  const retry = createMenuAction('Retry', 'reward-history-retry', () => { void refresh() })
  retry.hidden = true
  async function refresh(): Promise<void> {
    if (!load || pending || disposed) return
    const controller = new AbortController()
    pending = controller
    status.textContent = 'Loading reward receipts…'
    retry.hidden = true
    try {
      const history = await load(controller.signal)
      if (disposed || controller.signal.aborted) return
      group.update(progressionHistoryRows(history))
      group.root.hidden = false
      onSources(history)
      status.textContent = ''
    } catch (error) {
      if (disposed || controller.signal.aborted) return
      status.textContent = error instanceof Error ? error.message : 'Could not load reward receipts.'
      retry.hidden = false
    } finally {
      if (pending === controller) pending = undefined
    }
  }
  root.append(element('h3', 'setup-label', 'XP & stars'),
    element('p', 'modal-subtitle', `Up to ${MAX_HISTORY_RACES} recent Career race receipts and recorded Weekly Cup XP totals. Older race receipts may no longer be available.`),
    group.root)
  feedback.append(status, retry)
  if (load) void refresh()
  else status.textContent = 'Additional reward receipts are unavailable.'
  return { root, feedback, refresh: () => {
    pending?.abort()
    pending = undefined
    void refresh()
  }, dispose: () => { disposed = true; pending?.abort() } }
}

/** Open on demand. Keep the existing paint cursor and group records by their real date semantics. */
export function createRewardHistory(sources: HistorySources, close: () => void, backLabel: string) {
  const root = createUiSurface('section', 'paint-history', 'dense')
  root.setAttribute('aria-label', 'Reward history')
  const back = createMenuAction(backLabel, 'paint-history-back', close)
  const filterBar = element('nav', 'garage-collection-toolbar')
  filterBar.setAttribute('aria-label', 'Reward type')
  const paint = createPaintHistory(sources.paint, close, backLabel, true)
  let snapshot = sources.snapshot
  let metadata: CollectibleHistoryMetadata = {}
  const collection = createHistoryGroup(collectibleHistoryRows(snapshot), 'No collectible rewards yet.', 'reward-history-collectibles-more')
  const progression = createProgressionSection(sources.progression, next => {
    metadata = next
    collection.update(collectibleHistoryRows(snapshot, metadata))
  })
  const collectibles = createUiSurface('section', 'paint-history', 'dense')
  collectibles.append(element('h3', 'setup-label', 'Collectibles'),
    element('p', 'modal-subtitle', 'Cup awards and owned collectibles. Dates are shown when a committed receipt is available.'),
    collection.root)
  const panels = { paint: element('div'), collectibles: element('div'), progression: element('div') }
  panels.paint.append(paint.root)
  panels.collectibles.append(collectibles)
  panels.progression.append(progression.root)
  const filters = new Map<Filter, HTMLButtonElement>()
  function select(filter: Filter): void {
    for (const [key, control] of filters) control.setAttribute('aria-pressed', String(key === filter))
    for (const [key, panel] of Object.entries(panels)) panel.hidden = filter !== 'all' && key !== filter
    progression.feedback.hidden = filter === 'paint'
  }
  for (const filter of Object.keys(FILTERS) as Filter[]) {
    const control = createMenuAction(FILTERS[filter], `reward-history-filter-${filter}`, () => select(filter))
    filters.set(filter, control)
    filterBar.append(control)
  }
  root.append(back, element('h3', 'setup-label', 'Reward history'), filterBar, progression.feedback,
    panels.paint, panels.collectibles, panels.progression)
  select('all')
  return { root, refresh: (next: QuestSnapshot) => {
    snapshot = next
    collection.update(collectibleHistoryRows(snapshot, metadata))
    paint.refresh()
    progression.refresh()
  }, dispose: () => { paint.dispose(); progression.dispose() } }
}
