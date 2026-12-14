import type { Friend } from '@/domain/progression/friends'
import { COMMUNITY_REPORT_REASONS, type BlockedCreator, type CommunityReportKind } from '@/domain/community/publicContentPolicy'
import type { CloudProgressPort, PublicTrackListing } from '@/application/progression/cloudProgress'
import { createUiSurface, element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { MarketOperationRunner } from './trackMarketOperations'

interface SafetyOptions {
  readonly client: CloudProgressPort
  readonly list: HTMLElement
  readonly status: HTMLElement
  readonly current: () => boolean
  readonly isBusy: () => boolean
  readonly run: MarketOperationRunner
  readonly render: () => void
  readonly isCreatorScoped: () => boolean
  readonly changeCreator: (item: PublicTrackListing) => void
  readonly clearItems: () => void
  readonly resetPages: () => void
  readonly reload: () => Promise<void>
  readonly challengeCreator: ((friend: Friend) => void) | undefined
}

/** Owns the expanded creator card, report selection, friendship and block management. */
export class MarketSafety {
  private safetyItem: string | undefined
  private reportKind: CommunityReportKind | undefined
  private moderationExpanded = false
  private creatorFriend: Friend | null | undefined
  private blockedCreators: readonly BlockedCreator[] | undefined
  private readonly blockedPanel = createUiSurface('section', 'market-safety-panel')
  private readonly manageBlocked = createMenuAction('Blocked creators', 'market-blocked-creators', () => {
    if (this.options.isBusy()) return
    if (this.blockedCreators) { this.blockedCreators = undefined; this.options.render(); return }
    this.options.run(async () => {
      if (!this.options.client.listBlockedCreators) throw new Error('Blocked creators unavailable.')
      this.blockedCreators = await this.options.client.listBlockedCreators()
      this.options.status.textContent = ''
    })
  })

  constructor(private readonly options: SafetyOptions) {
    this.blockedPanel.setAttribute('aria-label', 'Blocked creators')
  }

  private canUseFriends(): boolean {
    const { client } = this.options
    return client.snapshot()?.friendsAllowed === true && Boolean(client.creatorFriend && client.actOnFriend)
  }

  mount(body: HTMLElement): void {
    // Block management is secondary to browsing, but remains available even on an empty catalog.
    if (this.options.client.listBlockedCreators && this.options.client.unblockPublicCreator) {
      const safety = element('details', 'market-community-safety')
      safety.append(element('summary', 'market-community-summary', 'Community safety'), this.manageBlocked, this.blockedPanel)
      body.append(safety)
    }
  }

  private friendshipLabel(friend: Friend | null | undefined): string {
    if (friend === undefined) return 'Check friendship'
    if (friend === null) return 'Add friend'
    if (friend.state === 'incoming') return 'Accept request'
    if (friend.state === 'outgoing') return 'Request sent'
    return 'Already friends'
  }

  private appendFriendActions(item: PublicTrackListing, group: HTMLElement): void {
    const friend = this.creatorFriend
    const action = createMenuAction(this.friendshipLabel(friend), `market-friend-${item.trackId}`, () => this.options.run(async () => {
      const { client, status } = this.options
      if (!client.actOnFriend || !client.creatorFriend) throw new Error('Friend actions unavailable.')
      if (friend?.state === 'incoming') await client.actOnFriend(friend.id, 'accept')
      this.creatorFriend = await client.creatorFriend(item.trackId, friend === null)
      status.textContent = this.creatorFriend?.state === 'outgoing' ? 'Friend request sent.' : ''
    }))
    action.disabled = this.options.isBusy() || friend?.state === 'outgoing' || friend?.state === 'accepted'
    group.append(action)
    if (friend?.state !== 'accepted' || !this.options.client.snapshot()?.trackChallengesAllowed) return
    this.appendChallenge(item, friend, group)
  }

  private appendChallenge(item: PublicTrackListing, friend: Friend, group: HTMLElement): void {
    const challenge = createMenuAction('Challenge creator', `market-challenge-${item.trackId}`, () => {
      if (!this.options.isBusy() && this.options.current()) this.options.challengeCreator?.(friend)
    })
    challenge.disabled = this.options.isBusy() || !this.options.challengeCreator
    group.append(challenge)
    if (!this.options.challengeCreator) group.append(element('p', 'modal-subtitle', 'Select a circuit with your saved ghost to send a challenge.'))
  }

  private creatorActions(item: PublicTrackListing, group: HTMLElement): void {
    if (this.canUseFriends()) this.appendFriendActions(item, group)
    if (!this.options.isCreatorScoped()) {
      const more = createMenuAction('More circuits by creator', `market-more-creator-${item.trackId}`, () => this.options.changeCreator(item))
      more.disabled = this.options.isBusy()
      group.append(more)
    }
  }
  private appendReportControls(item: PublicTrackListing, group: HTMLElement): void {
    if (!this.options.client.reportPublicTrack) return
    for (const kind of ['track', 'creator'] as const) {
      const choose = createMenuAction(kind === 'track' ? 'Report track' : 'Report creator', `market-report-${kind}-${item.trackId}`, () => {
        this.reportKind = kind
        this.options.render()
        this.options.list.querySelector<HTMLElement>(`[data-action="market-report-reason-${item.trackId}"]`)?.focus()
      })
      choose.disabled = this.options.isBusy()
      choose.setAttribute('aria-pressed', String(this.reportKind === kind))
      group.append(choose)
    }
    if (this.reportKind) {
      const kind = this.reportKind
      const reason = element('select', 'market-report-reason')
      reason.dataset.action = `market-report-reason-${item.trackId}`
      reason.setAttribute('aria-label', `Reason for reporting ${item.name}`)
      for (const [code, label] of COMMUNITY_REPORT_REASONS) {
        const option = element('option', '', label)
        option.value = code
        reason.append(option)
      }
      const send = createMenuAction('Send report', `market-report-send-${item.trackId}`, () => {
        const code = COMMUNITY_REPORT_REASONS.find(([value]) => value === reason.value)?.[0]
        if (!code) return
        this.options.run(async () => {
          if (!this.options.client.reportPublicTrack) throw new Error('Track reporting unavailable.')
          await this.options.client.reportPublicTrack(item.trackId, item.revision, kind, code)
          this.safetyItem = undefined
          this.reportKind = undefined
          this.options.status.textContent = 'Report sent for review.'
        })
      })
      reason.disabled = this.options.isBusy()
      send.disabled = this.options.isBusy()
      group.append(reason, send)
    }
  }
  controls(item: PublicTrackListing): HTMLElement {
    const group = element('div', 'market-safety-actions')
    const expanded = this.safetyItem === item.trackId
    const toggle = iconAction('Creator actions', 'more', `market-safety-${item.trackId}`, () => {
      if (this.options.isBusy() || !this.options.current()) return
      this.safetyItem = expanded ? undefined : item.trackId
      this.reportKind = undefined
      this.moderationExpanded = false
      this.creatorFriend = undefined
      this.options.render()
      this.options.list.querySelector<HTMLElement>(`[data-action="market-safety-${item.trackId}"]`)?.focus()
      if (!expanded && this.canUseFriends()) this.options.run(async refreshCatalog => {
        if (!this.options.client.creatorFriend) throw new Error('Creator friendship unavailable.')
        this.creatorFriend = await this.options.client.creatorFriend(item.trackId)
        this.options.status.textContent = ''
        refreshCatalog()
      }, true)
    }, 'market-card-more')
    toggle.disabled = this.options.isBusy()
    toggle.setAttribute('aria-expanded', String(expanded))
    group.append(toggle)
    group.classList.toggle('expanded', expanded)
    if (!expanded) return group
    this.creatorActions(item, group)
    if (this.options.client.reportPublicTrack || this.options.client.blockPublicCreator) {
      const moderation = createMenuAction('Report or block', `market-moderation-${item.trackId}`, () => {
        if (this.options.isBusy() || !this.options.current()) return
        this.moderationExpanded = !this.moderationExpanded
        this.reportKind = undefined
        this.options.render()
        this.options.list.querySelector<HTMLElement>(`[data-action="market-moderation-${item.trackId}"]`)?.focus()
      })
      moderation.disabled = this.options.isBusy()
      moderation.setAttribute('aria-expanded', String(this.moderationExpanded))
      group.append(moderation)
    }
    if (!this.moderationExpanded) return group
    this.appendReportControls(item, group)
    if (this.options.client.blockPublicCreator) {
      const block = createMenuAction('Block creator', `market-block-${item.trackId}`, () => this.options.run(async () => {
        if (!this.options.client.blockPublicCreator) throw new Error('Creator blocking unavailable.')
        await this.options.client.blockPublicCreator(item.trackId)
        this.options.clearItems()
        this.safetyItem = undefined
        this.reportKind = undefined
        this.options.resetPages()
        await this.options.reload()
        if (this.blockedCreators && this.options.client.listBlockedCreators) this.blockedCreators = await this.options.client.listBlockedCreators()
        this.options.status.textContent = 'Creator blocked. Open Community safety below the tracks to unblock.'
      }))
      block.disabled = this.options.isBusy()
      group.append(block)
    }
    return group
  }

  renderBlocked(): void {
    this.manageBlocked.disabled = this.options.isBusy()
    this.manageBlocked.setAttribute('aria-expanded', String(Boolean(this.blockedCreators)))
    this.blockedPanel.hidden = !this.blockedCreators
    this.blockedPanel.replaceChildren()
    if (this.blockedCreators) {
      this.blockedPanel.append(element('h3', 'market-track-title', 'Blocked creators'))
      if (!this.blockedCreators.length) this.blockedPanel.append(element('p', 'modal-subtitle', 'No blocked creators.'))
      for (const creator of this.blockedCreators) {
        const unblock = createMenuAction(`Unblock ${creator.name}`, `market-unblock-${creator.key}`, () => this.options.run(async () => {
          if (!this.options.client.unblockPublicCreator || !this.options.client.listBlockedCreators) throw new Error('Blocked creators unavailable.')
          await this.options.client.unblockPublicCreator(creator.key)
          this.blockedCreators = await this.options.client.listBlockedCreators()
          this.options.resetPages()
          await this.options.reload()
          this.options.status.textContent = 'Creator unblocked.'
        }))
        unblock.disabled = this.options.isBusy()
        this.blockedPanel.append(unblock)
      }
    }
  }

  expanded(trackId: string): boolean { return this.safetyItem === trackId }
  available(): boolean {
    const { client, isCreatorScoped } = this.options
    return Boolean(!isCreatorScoped() || this.canUseFriends() || client.reportPublicTrack || client.blockPublicCreator)
  }
}
