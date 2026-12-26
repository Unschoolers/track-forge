import { adminTime } from './adminTime'
import { adminMetric, adminStatus } from './adminComponents'
import { button, createUiSurface, element } from '@/ui/dom'
import { COMMUNITY_REPORT_REASONS } from '@/domain/community/publicContentPolicy'
import { adminIcon } from './adminIcons'
import './moderation.css'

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

type ModerationActions = {
  inspect: (item: ModerationCase, evidenceIndex: number, target: HTMLElement) => void
  decide: (item: ModerationCase, action: Decision) => void
}

export function createModerationPanel(queue: ModerationQueue, showMonitoring: boolean, actions: ModerationActions): HTMLElement {
  const panel = element('div', 'admin-list admin-moderation-list')
  const visible = queue.items.filter(item => showMonitoring || item.priority !== 'monitor')
  if (!visible.length) panel.append(element('p', 'admin-empty', showMonitoring ? 'No pending reports.' : 'Nothing needs your attention.'))
  const firstAttention = visible.find(item => item.priority !== 'monitor')
  for (const item of visible) panel.append(createModerationCase(item, actions, item === firstAttention || item.requested.length > 0))
  if (queue.total > queue.items.length) panel.append(element('p', 'admin-muted', 'More cases are pending. Resolve cases and refresh to see more.'))
  return panel
}

function createModerationCase(item: ModerationCase, actions: ModerationActions, expanded: boolean): HTMLElement {
  const card = createUiSurface('article', 'admin-case admin-moderation-case', 'dense')
  const disclosure = element('details', 'admin-moderation-disclosure')
  disclosure.open = expanded
  disclosure.append(moderationSummary(item), moderationDetails(item, actions))
  card.append(disclosure)
  return card
}

function moderationSummary(item: ModerationCase): HTMLElement {
  const summary = element('summary', 'admin-moderation-summary')
  const identity = element('span', 'admin-moderation-identity')
  const heading = element('span', 'admin-moderation-heading')
  const priority = adminStatus(item.priority === 'urgent' ? 'Urgent' : item.priority === 'review' ? 'Review' : 'Monitoring', item.priority === 'urgent' ? 'critical' : item.priority === 'review' ? 'attention' : 'neutral')
  priority.classList.add('admin-priority')
  priority.dataset.priority = item.priority
  heading.append(priority, element('strong', 'admin-moderation-title', item.title))
  const reasonLabels = item.reasons.map(reason => COMMUNITY_REPORT_REASONS.find(([code]) => code === reason)?.[1] ?? reason)
  const metadata = element('span', 'admin-moderation-metadata')
  metadata.append(element('span', 'admin-moderation-type', caseType(item.scope)),
    element('span', 'admin-moderation-report-count', `${item.reporters24h} ${item.reporters24h === 1 ? 'reporter' : 'reporters'} in 24h`))
  identity.append(heading, metadata)
  if (reasonLabels.length) identity.append(element('span', 'admin-moderation-reasons', reasonLabels.join(' · ')))
  const chevron = adminIcon('next')
  chevron.classList.add('admin-moderation-chevron')
  summary.append(identity, chevron)
  return summary
}

function moderationDetails(item: ModerationCase, actions: ModerationActions): HTMLElement {
  const details = element('div', 'admin-moderation-details')
  const metrics = element('div', 'admin-report-metrics admin-moderation-metrics')
  for (const metric of [{ label: '24h', value: item.reporters24h }, { label: '7 days', value: item.reporters7d }, { label: 'All time', value: item.reporters }]) {
    metrics.append(adminMetric(metric.label, metric.value))
  }
  const oldest = element('div', 'admin-muted admin-moderation-oldest')
  oldest.append(element('span', '', 'Oldest report'), adminTime(item.oldest))

  const evidence = createUiSurface('section', 'admin-evidence admin-moderation-evidence', 'dense')
  evidence.setAttribute('aria-label', 'Evidence preview')
  const evidenceLabel = element('span', 'admin-moderation-evidence-label', item.evidenceCount === 1 ? '1 evidence item' : `${item.evidenceCount} evidence items`)
  const inspect = button('Inspect evidence', 'admin-inspect', () => actions.inspect(item, 0, evidence), 'tf-menu-action tf-menu-action--primary')
  inspect.setAttribute('aria-label', `Inspect evidence for ${item.title}`)
  const evidenceTools = element('div', 'admin-moderation-evidence-tools')
  evidenceTools.append(evidenceLabel, inspect)

  const decisions = element('details', 'admin-row-actions admin-moderation-decisions')
  decisions.open = item.requested.length > 0
  decisions.append(element('summary', '', 'Choose a moderation action'))
  const tools = element('div', 'admin-actions admin-moderation-action-list')
  for (const option of decisionOptions(item)) tools.append(decisionButton(item, option, actions))
  decisions.append(tools)
  if (item.requested.length) {
    const retry = element('p', 'admin-moderation-retry', `Decision in progress · retry the original action: ${item.requested.join(', ')}`)
    retry.setAttribute('role', 'status')
    details.append(retry)
  }
  details.append(element('span', 'admin-moderation-type', 'Distinct reporters'), metrics, oldest, evidenceTools, evidence, decisions)
  return details
}

function caseType(scope: ModerationCase['scope']): string {
  if (scope === 'track') return 'Marketplace track'
  if (scope === 'cup-entry') return 'Cup result'
  return 'Creator'
}

function decisionOptions(item: ModerationCase): { action: Decision; label: string }[] {
  const options: { action: Decision; label: string }[] = [{ action: 'dismissed', label: 'Dismiss all reports' }]
  if (item.scope === 'track') options.push({ action: 'track-hidden', label: 'Hide track' })
  if (item.scope === 'cup-entry') options.push({ action: 'cup-entry-hidden', label: 'Hide racer identity' })
  if (item.canSuspend) options.push({ action: 'creator-suspended', label: 'Suspend creator' })
  return options
}

function decisionButton(item: ModerationCase, option: { action: Decision; label: string }, actions: ModerationActions): HTMLButtonElement {
  const control = button(option.label, `admin-${option.action}`, () => actions.decide(item, option.action), `tf-menu-action${option.action === 'dismissed' ? '' : ' button-danger'}`)
  control.disabled = item.requested.some(action => action !== option.action)
  if (option.action !== 'dismissed') control.classList.add('admin-moderation-destructive')
  return control
}
