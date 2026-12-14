import { createRaceReaction } from './raceReaction'
import { challengeDeliveryMessage } from '@/application/progression/challengeDeliveryError'
import { beatsGhost, matchesChallengeSettings } from '@/domain/track/creatorGhostChallenge'
import type { RaceResult } from '@/application/race/raceSession'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { hasAcceptedCommunityPolicy, rememberCommunityPolicy } from '@/application/progression/communityConsent'
import { COMMUNITY_POLICY } from '@/domain/community/publicContentPolicy'
import type { Track, CreatorGhostChallenge } from '@/domain/model'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { DEFAULT_REACTION_LOADOUT, ownsReaction, reactionLabel } from '@/domain/progression/reactionLoadout'
import { button, createUiSurface, element } from '@/ui/dom'

export interface GhostReplyAction {
  reaction: RaceReaction | undefined
  status: 'ready' | 'sending' | 'sent' | 'failed'
  errorMessage?: string
  equippedReactions?(): readonly RaceReaction[]
  policyAccepted?(): boolean
  send(): Promise<void>
}

/** Only the account that downloaded this signed inbox ghost can reply to its message. */
export class InboxGhostReply {
  private readonly actions = new WeakMap<RaceResult, GhostReplyAction>()

  matches(track: Track): boolean {
    return !!track.inboxChallengeOrigin && !!track.signedSource && !!track.creatorChallenge
  }

  action(track: Track, ghost: CreatorGhostChallenge, result: RaceResult, cloud: CloudProgressPort | undefined, equippedReactions: () => readonly RaceReaction[] = () => DEFAULT_REACTION_LOADOUT): GhostReplyAction | undefined {
    const source = track.inboxChallengeOrigin
    if (!source || !this.matches(track) || !cloud?.replyTrackChallenge) return undefined
    if (!track.creatorChallenge || !matchesChallengeSettings(track.creatorChallenge, ghost) || !beatsGhost(ghost.time, track.creatorChallenge.time)) return undefined
    const sendReply = cloud.replyTrackChallenge.bind(cloud)
    const epoch = cloud.accountEpoch?.()
    const current = () => cloud.snapshot()?.userId === source.owner && cloud.accountEpoch?.() === epoch
    if (!current()) return undefined
    const prior = this.actions.get(result)
    if (prior) return prior
    let content: string | undefined
    let submittedReaction: RaceReaction | undefined
    const action: GhostReplyAction = {
      reaction: undefined, status: 'ready', equippedReactions,
      policyAccepted: () => current() && hasAcceptedCommunityPolicy(cloud),
      async send() {
        if (!action.reaction || action.status === 'sending' || action.status === 'sent') return
        if (action.status === 'ready') submittedReaction = action.reaction
        action.status = 'sending'
        try {
          if (!current()) throw new Error('Challenge account changed.')
          if (!submittedReaction || !ownsReaction(submittedReaction, cloud.snapshot()?.progress?.driverProgress) || !equippedReactions().includes(submittedReaction)) throw new Error('Reaction is not equipped or unlocked.')
          await rememberCommunityPolicy(cloud)
          if (!current()) throw new Error('Challenge account changed.')
          content ??= await serializeSharedTrack(track, ghost)
          if (!current()) throw new Error('Challenge account changed.')
          await sendReply(source.id, content, submittedReaction)
          action.status = 'sent'
        } catch (error) {
          console.error('Challenge reply failed', error)
          action.errorMessage = challengeDeliveryMessage(error)
          action.status = 'failed'
        }
      },
    }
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
  const rules = element('details', 'ghost-reply-rules results-builds')
  rules.append(element('summary', 'results-history-toggle', 'Community rules'), element('p', 'modal-subtitle', COMMUNITY_POLICY))
  function refresh(): void {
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
  refresh()
  return { reactions, status, rules, send }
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
