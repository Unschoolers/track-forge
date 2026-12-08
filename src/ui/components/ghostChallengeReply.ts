import type { RaceResult } from '@/application/race/raceSession'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { COMMUNITY_POLICY } from '@/domain/community/publicContentPolicy'
import type { Track, CreatorGhostChallenge } from '@/domain/model'
import { RACE_REACTIONS, isRaceReaction, type RaceReaction } from '@/domain/progression/trackChallenge'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, element } from '@/ui/dom'

interface Source {
  readonly id: string
  readonly content: string
  readonly owner: string
  readonly epoch: number | undefined
}

export interface GhostReplyAction {
  reaction: RaceReaction | undefined
  status: 'ready' | 'sending' | 'sent' | 'failed'
  send(): Promise<void>
}

/** Session-only binding to the exact downloaded signed challenge, not its track name. */
export class InboxGhostReply {
  private source: Source | undefined
  private readonly actions = new WeakMap<RaceResult, GhostReplyAction>()

  remember(source: Source): void { this.source = source }
  clear(): void { this.source = undefined }

  matches(track: Track): boolean {
    return !!this.source && (track.signedChallengeSource ?? track.signedSource) === this.source.content
  }

  action(track: Track, ghost: CreatorGhostChallenge, result: RaceResult, cloud: CloudProgressPort | undefined): GhostReplyAction | undefined {
    const source = this.source
    if (!source || !this.matches(track) || !cloud?.replyTrackChallenge) return undefined
    const current = () => this.source === source && cloud.snapshot()?.userId === source.owner && cloud.accountEpoch?.() === source.epoch
    if (!current()) return undefined
    const prior = this.actions.get(result)
    if (prior) return prior
    let content: string | undefined
    let submittedReaction: RaceReaction | undefined
    const action: GhostReplyAction = {
      reaction: undefined, status: 'ready',
      async send() {
        if (action.status === 'sending' || action.status === 'sent') return
        if (action.status === 'ready') submittedReaction = action.reaction
        action.status = 'sending'
        try {
          if (!current()) throw new Error('Challenge account changed.')
          content ??= await serializeSharedTrack(track, ghost)
          if (!current()) throw new Error('Challenge account changed.')
          await cloud.replyTrackChallenge!(source.id, content, submittedReaction)
          action.status = 'sent'
        } catch (error) {
          console.error('Challenge reply failed', error)
          action.status = 'failed'
        }
      },
    }
    this.actions.set(result, action)
    return action
  }
}

export function createGhostReplyControls(action: GhostReplyAction) {
  const reactions = element('div', 'results-secondary')
  reactions.setAttribute('role', 'group')
  reactions.setAttribute('aria-label', 'Optional reaction')
  const names = { kiss: 'Kiss', smile: 'Smile', cry: 'Cry', angry: 'Angry', skull: 'Skull', peace: 'Peace' }
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const send = button('SEND BACK MY TIME', 'share-challenge-result', () => { void submit() }, 'button button-primary')
  for (const [id, emoji] of Object.entries(RACE_REACTIONS)) {
    if (!isRaceReaction(id)) continue
    const choice = button(emoji, 'ghost-reaction-' + id, () => {
      if (action.status !== 'ready') return
      action.reaction = action.reaction === id ? undefined : id
      refresh()
    })
    choice.setAttribute('aria-label', names[id])
    choice.dataset.reaction = id
    reactions.append(choice)
  }
  const rules = element('details', 'results-builds')
  rules.append(element('summary', 'results-history-toggle', 'Community rules'), element('p', 'modal-subtitle', COMMUNITY_POLICY))
  function refresh(): void {
    for (const choice of reactions.querySelectorAll('button')) {
      const selected = choice.dataset.reaction === action.reaction
      choice.setAttribute('aria-pressed', String(selected))
      choice.style.opacity = action.reaction && !selected ? '0.55' : ''
      choice.disabled = action.status !== 'ready'
    }
    send.disabled = action.status === 'sending' || action.status === 'sent'
    send.textContent = action.status === 'sent' ? 'SENT' : action.status === 'sending' ? 'SENDING…' : 'SEND BACK MY TIME'
    status.textContent = action.status === 'failed' ? 'Could not send. Tap to retry.' :
      action.status === 'sent' ? 'Your winning ghost was sent.' : action.status === 'sending' ? 'Sending your ghost…' :
      'Choose an optional reaction. Sending accepts the community rules.'
  }
  async function submit(): Promise<void> {
    const pending = action.send()
    refresh()
    await pending
    refresh()
  }
  refresh()
  return { reactions, status, rules, send }
}
