import { challengeDeliveryMessage } from '@/application/progression/challengeDeliveryError'
import { rememberCommunityPolicy } from '@/application/progression/communityConsent'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { createCommunityConsent } from '@/ui/components/communityConsent'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { Friend } from '@/domain/progression/friends'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, element } from '@/ui/dom'

interface ChallengeSenderAccess {
  cloud?: Pick<CloudProgressPort, 'snapshot' | 'acceptCommunityPolicy'>
  send(recipient: string, content: string, policyVersion: string, signal: AbortSignal): Promise<void>
  list(signal: AbortSignal): Promise<readonly Friend[]>
  selectedId?: string | undefined
  playerName?: string
  playerAvatar?: Friend['avatar']
  current(): boolean
}

function racerIdentity(name: string, avatar?: Friend['avatar']): HTMLElement {
  const racer = element('div', 'challenge-racer')
  racer.append(createRacerPortrait(name, avatar), element('strong', 'challenge-racer-name', name))
  return racer
}

function createRecipientView(access: ChallengeSenderAccess) {
  const root = element('div', 'challenge-sender')
  const picker = element('div', 'challenge-picker')
  picker.hidden = access.selectedId !== undefined
  const label = element('label', 'name-label', 'Choose a friend')
  const input = element('select', 'name-input')
  input.id = 'challenge-recipient'
  input.name = 'challenge-recipient'
  label.htmlFor = input.id
  const placeholder = element('option', '', 'Select a racer')
  placeholder.value = ''
  input.append(placeholder)
  picker.append(label, input)
  const matchup = element('div', 'challenge-matchup')
  matchup.hidden = true
  const notice = element('p', 'modal-subtitle', 'Loading friends…')
  notice.setAttribute('role', 'status')
  root.append(picker, matchup, notice)
  return { root, input, picker, matchup, notice }
}

function loadRecipients(access: ChallengeSenderAccess, view: ReturnType<typeof createRecipientView>,
  signal: AbortSignal, select: (friends: readonly Friend[], id: string) => boolean) {
  const { input, picker, notice } = view
  const current = () => !signal.aborted && access.current()
  void access.list(signal).then(items => {
    if (!current()) return
    const friends = items.filter(item => item.state === 'accepted')
    notice.hidden = true
    if (access.selectedId !== undefined) {
      if (!select(friends, access.selectedId)) {
        notice.hidden = false
        notice.textContent = 'This friend is no longer available for challenges.'
      }
      return
    }
    for (const friend of friends) {
      const option = element('option', '', friend.name)
      option.value = friend.id
      input.append(option)
    }
    if (!friends.length) {
      notice.hidden = false
      notice.textContent = 'Add an accepted friend in Friends first.'
    }
    input.addEventListener('change', () => select(friends, input.value))
  }).catch(error => {
    if (current()) {
      console.error('Friend selection unavailable', error)
      picker.hidden = true
      notice.textContent = 'Unable to load friends. Go back and try again.'
    }
  })
}

/** Reuse one signed ghost across recipients and retries within this dialog. */
export function createTrackChallengeSender(track: Track, ghost: CreatorGhostChallenge, access: ChallengeSenderAccess) {
  const abort = new AbortController()
  const view = createRecipientView(access)
  const { root, input, matchup } = view
  const actions = element('form', 'challenge-actions')
  const consent = createCommunityConsent(access.cloud, 'challenge-accept-rules', refresh)
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const send = button('Send challenge', 'challenge-send', () => { void submit() }, 'button button-primary')
  let busy = false
  const delivered = new Set<string>()
  let recipient: Friend | undefined
  let content: string | undefined
  const current = () => !abort.signal.aborted && access.current()

  function eligibleRecipient(): Friend | undefined {
    if (busy || !recipient || delivered.has(recipient.id) || !consent.allowsSubmit() || !current()) return
    return recipient
  }

  function refresh(): void {
    input.disabled = busy
    consent.refresh(busy)
    send.disabled = !eligibleRecipient()
    if (recipient && delivered.has(recipient.id)) status.textContent = `Challenge sent to ${recipient.name}.`
  }

  function selectFriend(friends: readonly Friend[], id: string): boolean {
    if (busy || !current()) return false
    status.textContent = ''
    recipient = friends.find(friend => friend.id === id)
    matchup.replaceChildren()
    matchup.hidden = !recipient
    if (recipient) {
      matchup.append(racerIdentity(access.playerName ?? 'You', access.playerAvatar),
        element('span', 'challenge-versus', 'VS'), racerIdentity(recipient.name, recipient.avatar))
    }
    refresh()
    return Boolean(recipient)
  }

  async function submit(): Promise<void> {
    const friend = eligibleRecipient()
    if (!friend) return
    busy = true
    refresh()
    status.textContent = 'Sending track and ghost…'
    try {
      await rememberCommunityPolicy(access.cloud)
      if (!current()) return
      content ??= await serializeSharedTrack(track, ghost)
      if (!current()) return
      await access.send(friend.id, content, COMMUNITY_POLICY_VERSION, abort.signal)
      if (current()) delivered.add(friend.id)
    } catch (error) {
      if (current()) {
        console.error('Track challenge delivery failed', error)
        status.textContent = challengeDeliveryMessage(error)
      }
    } finally {
      busy = false
      if (current()) refresh()
    }
  }

  actions.addEventListener('submit', event => { event.preventDefault(); void submit() })
  actions.append(consent.element, send, status)
  refresh()
  loadRecipients(access, view, abort.signal, selectFriend)
  return { element: root, actions, dispose: () => abort.abort() }
}
