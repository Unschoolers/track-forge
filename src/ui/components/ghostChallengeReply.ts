import { createRaceReaction } from './raceReaction'
import { beatsGhost, matchesChallengeSettings } from '@/domain/track/creatorGhostChallenge'
import type { RaceResult } from '@/application/race/raceSession'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { COMMUNITY_POLICY, COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { Track, CreatorGhostChallenge } from '@/domain/model'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { DEFAULT_REACTION_LOADOUT, reactionLabel } from '@/domain/progression/reactionLoadout'
import { button, createUiSurface, element } from '@/ui/dom'
import { IndexedDbChallengeReplyRepository } from '@/infrastructure/storage/indexedDbChallengeReplyRepository'
import type { SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'
import { savedReplyAction, stageSavedReply } from './savedChallengeReplyActions'

export interface GhostReplyAction {
  reaction: RaceReaction | undefined
  status: 'ready' | 'sending' | 'sent' | 'failed'
  errorMessage?: string
  equippedReactions?(): readonly RaceReaction[]
  policyAccepted?(): boolean
  saveFailed?(): boolean
  retrySave?(): Promise<void>
  onSaveChange?(changed: () => void): void
  send(): Promise<void>
}

/** Only the account that downloaded this signed inbox ghost can reply to its message. */
export class InboxGhostReply {
  private readonly actions = new WeakMap<RaceResult, GhostReplyAction>()
  constructor(private readonly store: SavedChallengeReplyStore = new IndexedDbChallengeReplyRepository()) {}

  matches(track: Track): boolean {
    return !!track.inboxChallengeOrigin && !!track.signedSource && !!track.creatorChallenge
  }

  action(track: Track, ghost: CreatorGhostChallenge, result: RaceResult, cloud: CloudProgressPort | undefined, equippedReactions: () => readonly RaceReaction[] = () => DEFAULT_REACTION_LOADOUT): GhostReplyAction | undefined {
    const source = track.inboxChallengeOrigin
    if (!source || !this.matches(track) || !cloud?.replyTrackChallenge) return undefined
    if (!track.creatorChallenge || !matchesChallengeSettings(track.creatorChallenge, ghost) || !beatsGhost(ghost.time, track.creatorChallenge.time)) return undefined
    const epoch = cloud.accountEpoch?.()
    const current = () => cloud.snapshot()?.userId === source.owner && cloud.accountEpoch?.() === epoch
    if (!current()) return undefined
    const prior = this.actions.get(result)
    if (prior) return prior
    const operationId = crypto.randomUUID()
    const draft = stageSavedReply(this.store, source.owner, async () => ({
      version: 1, owner: source.owner, messageId: source.id, operationId,
      policyVersion: COMMUNITY_POLICY_VERSION, content: await serializeSharedTrack(track, ghost),
    }))
    const action = savedReplyAction(draft, cloud, current, equippedReactions)
    this.actions.set(result, action)
    return action
  }
}

export function createGhostReplyControls(action: GhostReplyAction, onSent: () => void) {
  const reactions = createUiSurface('div', 'ghost-reaction-picker')
  reactions.setAttribute('role', 'group')
  reactions.setAttribute('aria-label', 'Choose a reaction (required)')
  const status = element('p', 'modal-subtitle ghost-reply-status')
  status.setAttribute('role', 'status')
  const send = button('', 'share-challenge-result', () => { void submit() }, 'button button-primary')
  const label = element('span', 'ghost-reply-send-label')
  send.append(label)
  for (const id of action.equippedReactions?.() ?? DEFAULT_REACTION_LOADOUT) {
    const choice = button('', `ghost-reaction-${id}`, () => {
      if (action.status !== 'ready') return
      action.reaction = action.reaction === id ? undefined : id
      refresh()
    })
    choice.append(createRaceReaction(id, true))
    choice.setAttribute('aria-label', reactionLabel(id))
    choice.dataset.reaction = id
    reactions.append(choice)
  }
  const save = button('Retry saving ghost', 'retry-save-ghost', () => {
    void action.retrySave?.().catch(() => undefined)
  })
  const rules = element('details', 'ghost-reply-rules results-builds')
  rules.append(element('summary', 'results-history-toggle', 'Community rules'), element('p', 'modal-subtitle', COMMUNITY_POLICY))
  function refresh(): void {
    save.hidden = !action.saveFailed?.()
    updateReactionChoices(reactions, action)
    updateReplyStatus(action, send, label, rules, status)
  }
  async function submit(): Promise<void> {
    if (send.disabled) return
    const pending = action.send()
    refresh()
    await pending
    refresh()
    if (action.status === 'sent') onSent()
  }
  action.onSaveChange?.(refresh)
  refresh()
  return { reactions, status, rules, send, save }
}

function updateReactionChoices(reactions: HTMLElement, action: GhostReplyAction): void {
  for (const choice of reactions.querySelectorAll('button')) {
    choice.setAttribute('aria-pressed', String(choice.dataset.reaction === action.reaction))
    choice.disabled = action.status !== 'ready'
  }
}

function replyButtonLabel(status: GhostReplyAction['status']): string {
  if (status === 'sent') return 'SENT'
  if (status === 'sending') return 'SENDING…'
  if (status === 'failed') return 'RETRY SEND'
  return 'SEND BACK MY TIME'
}

function replyStatusMessage(action: GhostReplyAction, rulesHidden: boolean): string {
  if (action.saveFailed?.()) return 'Could not save your ghost. Retry saving before updating.'
  if (action.status === 'failed') return action.errorMessage ?? 'Could not send. Tap to retry.'
  if (action.status === 'sent') return 'Your winning ghost was sent.'
  if (action.status === 'sending') return 'Sending your ghost…'
  return rulesHidden
    ? 'Choose a reaction to send your winning ghost.'
    : 'Choose a reaction to send your winning ghost. Sending accepts the community rules.'
}

function updateReplyStatus(
  action: GhostReplyAction,
  send: HTMLButtonElement,
  label: HTMLElement,
  rules: HTMLDetailsElement,
  status: HTMLElement,
): void {
  send.disabled = !action.reaction || action.status === 'sending' || action.status === 'sent'
  label.textContent = replyButtonLabel(action.status)
  rules.hidden = action.policyAccepted?.() === true
  status.textContent = replyStatusMessage(action, rules.hidden)
}
