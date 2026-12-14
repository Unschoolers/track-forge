import type { PublicTrackListing, PublicTrackVote } from '@/application/progression/cloudProgress'
import { classifyGhostDuration, TRACK_TAGS } from '@/domain/track/trackDiscovery'
import { button, createUiSurface, element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createMenuAction } from '@/ui/menu/menuControls'
import { formatRaceTime } from '@/ui/format'
import { createTrackSummary } from '@/ui/components/trackSummary'

interface MarketCardOptions {
  readonly busy: boolean
  readonly changeCreator: ((item: PublicTrackListing) => void) | undefined
  readonly download: (item: PublicTrackListing, intent: 'race' | 'save') => void
  readonly vote: ((item: PublicTrackListing, next: PublicTrackVote) => void) | undefined
  readonly safety: ((item: PublicTrackListing) => HTMLElement) | undefined
  readonly expanded: boolean
}

function formatGhostTime(seconds: number): string {
  const durationClass = classifyGhostDuration(seconds)
  return durationClass === 'unknown' ? 'Time unavailable' : `${formatRaceTime(seconds)} · ${durationClass}`
}

function createMarketSummary(item: PublicTrackListing, options: MarketCardOptions): HTMLElement {
  const creatorAction = options.changeCreator ? button(item.author, `market-creator-${item.trackId}`, () => options.changeCreator?.(item), 'market-creator-link') : undefined
  if (creatorAction) {
    creatorAction.setAttribute('aria-label', `More circuits by ${item.author}`)
    creatorAction.disabled = options.busy
    creatorAction.title = item.author
  }
  const summary = createTrackSummary({ ...(item.preview ? { path: item.preview, environmentId: item.preview.environmentId } : {}), title: item.name, author: item.author,
    ...(item.ghostTime !== undefined ? { ghostTime: `Ghost · ${formatGhostTime(item.ghostTime)}`, ghostClass: 'market-ghost-time' } : {}),
    ...(creatorAction ? { authorAction: creatorAction } : {}) })
  const identityMeta = element('span', 'market-identity-meta')
  const ghost = summary.copy.querySelector('.market-ghost-time')
  if (item.shortCode) identityMeta.append(element('span', 'market-track-code', `#${item.shortCode}`))
  if (ghost) {
    ghost.textContent = ghost.textContent?.replace(/^Ghost · /, '') ?? ''
    identityMeta.append(ghost)
  }
  if (identityMeta.childElementCount) summary.copy.append(identityMeta)
  if (item.tags?.length) {
    const metadata = element('details', 'market-track-metadata')
    metadata.append(element('summary', 'market-track-metadata-toggle', 'Track details'),
      element('span', 'market-track-tags', item.tags.map(tag => TRACK_TAGS.find(candidate => candidate.id === tag)?.label ?? tag).join(' · ')))
    summary.copy.append(metadata)
  }
  const content = createUiSurface('div', 'track-card-select market-card-content', 'dense')
  content.append(summary.preview, summary.copy)
  return content
}

function createImportAction(item: PublicTrackListing, intent: 'race' | 'save', options: MarketCardOptions): HTMLButtonElement {
  const invoke = () => options.download(item, intent)
  const action = intent === 'race'
    ? createMenuAction('Race', `market-race-${item.trackId}`, invoke, 'primary')
    : iconAction('Save to library', 'bookmark', `market-download-${item.trackId}`, invoke, 'market-card-save')
  action.disabled = options.busy
  action.setAttribute('aria-label', `${intent === 'race' ? 'Race ' : 'Save to library: '}${item.name}`)
  return action
}

function createMarketVotes(item: PublicTrackListing, options: MarketCardOptions): HTMLElement {
  const votes = element('div', 'market-votes')
  votes.setAttribute('role', 'group')
  votes.setAttribute('aria-label', `Vote for ${item.name}`)
  for (const [label, value] of [['↑', 1], ['↓', -1]] as const) {
    const control = button(label, `market-vote-${value === 1 ? 'up-' : 'down-'}${item.trackId}`,
      () => options.vote?.(item, item.myVote === value ? 0 : value), 'setup-choice market-vote')
    control.setAttribute('aria-label', `${value === 1 ? 'Upvote ' : 'Downvote '}${item.name}`)
    control.setAttribute('aria-pressed', String(item.myVote === value))
    control.classList.toggle('active', item.myVote === value)
    control.disabled = options.busy || item.isOwner || !options.vote
    if (value === -1) {
      const score = element('span', 'market-score', String(item.score))
      score.setAttribute('aria-label', `Score ${item.score}`)
      votes.append(score)
    }
    votes.append(control)
  }
  return votes
}

export function createMarketCard(item: PublicTrackListing, options: MarketCardOptions): HTMLElement {
  const row = createUiSurface('article', 'track-card market-card')
  const actions = element('div', 'market-track-actions')
  if (item.isOwner) actions.append(element('span', 'market-owned-label', `Published by you · Score ${item.score}`))
  else {
    actions.append(createImportAction(item, 'race', options), createImportAction(item, 'save', options), createMarketVotes(item, options))
    if (options.safety) {
      row.classList.add('market-card-with-safety')
      row.classList.toggle('market-card-expanded', options.expanded)
      actions.append(options.safety(item))
    }
  }
  row.append(createMarketSummary(item, options), actions)
  return row
}
