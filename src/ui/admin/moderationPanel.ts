import { button, createUiSurface, element } from '@/ui/dom'
import { COMMUNITY_REPORT_REASONS } from '@/domain/community/publicContentPolicy'
export type Decision = 'dismissed' | 'track-hidden' | 'cup-entry-hidden' | 'creator-suspended'
export interface ModerationCase {
  id: string
  title: string
  scope: 'track' | 'creator' | 'cup-entry'
  priority: 'urgent' | 'review' | 'monitor'
  reporters24h: number
  reporters7d: number
  reporters: number
  oldest: number
  reasons: string[]
  requested: Decision[]
  creatorKey: string
  canSuspend: boolean
  evidenceCount: number
  lookup: { scope: 'creator'; creatorKey: string } | { scope: 'content'; trackId: string; revision: string; cupBoardId?: string }
}
export interface ModerationQueue { items: ModerationCase[]; total: number; needsReview: number }
export function createModerationPanel(queue: ModerationQueue, showMonitoring: boolean, actions: {
  inspect: (item: ModerationCase, evidenceIndex: number, target: HTMLElement) => void
  decide: (item: ModerationCase, action: Decision) => void
}): HTMLElement {
  const panel = element('div', 'admin-list')
  const visible = queue.items.filter(item => showMonitoring || item.priority !== 'monitor')
  if (!visible.length) panel.append(element('p', 'admin-empty', showMonitoring ? 'No pending reports.' : 'Nothing needs your attention.'))
  for (const item of visible) {
    const card = createUiSurface('article', 'admin-case', 'dense')
    const type = item.scope === 'track' ? 'Marketplace track' : item.scope === 'cup-entry' ? 'Cup result' : 'Creator'
    card.append(element('p', 'admin-kicker', type + ' · ' + item.priority.toUpperCase()), element('h2', '', item.title),
      element('p', '', item.reporters24h + ' unique reporters / 24h · ' + item.reporters7d + ' / 7 days · ' + item.reporters + ' total'),
      element('p', 'admin-muted', item.reasons.map(reason => COMMUNITY_REPORT_REASONS.find(([code]) => code === reason)?.[1] ?? reason).join(' · ')),
      element('p', 'admin-muted', 'Oldest report: ' + new Date(item.oldest).toLocaleString()))
    const evidence = createUiSurface('section', 'admin-evidence', 'dense')
    const tools = element('div', 'admin-actions')
    const inspect = button('Inspect evidence', 'admin-inspect', () => actions.inspect(item, 0, evidence), 'tf-menu-action')
    tools.append(inspect)
    const options: { action: Decision; label: string }[] = [{ action: 'dismissed', label: 'Dismiss all reports' }]
    if (item.scope === 'track') options.push({ action: 'track-hidden', label: 'Hide track' })
    if (item.scope === 'cup-entry') options.push({ action: 'cup-entry-hidden', label: 'Hide racer identity' })
    if (item.canSuspend) options.push({ action: 'creator-suspended', label: 'Suspend creator' })
    for (const option of options) {
      const control = button(option.label, 'admin-' + option.action, () => actions.decide(item, option.action), 'tf-menu-action' + (option.action === 'dismissed' ? '' : ' button-danger'))
      control.disabled = item.requested.some(action => action !== option.action)
      tools.append(control)
    }
    if (item.requested.length) card.append(element('p', 'admin-muted', 'Decision in progress: ' + item.requested.join(', ') + '. Retry that action.'))
    card.append(tools, evidence)
    panel.append(card)
  }
  if (queue.total > queue.items.length) panel.append(element('p', 'admin-muted', 'Showing first 50 prioritized cases. Resolve cases and refresh to see more.'))
  return panel
}
